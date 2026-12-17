import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { z } from "@hono/zod-openapi";
import { mcpRevocation, oauthConsent } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { decode } from "hono/jwt";
import { APIError } from "better-auth/api";
import { genericOAuth, jwt, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { and, arrayContains, eq, notExists } from "drizzle-orm";
import { writeAudit } from "./admin-audit";
import { database } from "./db";
import { confirmGroups, oidcIdentity } from "./oidc-groups";
import { actions, provisionMembership, systemRoles } from "./rbac";

const env = parseEnv(process.env);
const appPath = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "";
const baseURL = appPath ? new URL(`${appPath}/api/auth`, env.BETTER_AUTH_URL).href : env.BETTER_AUTH_URL;

export const mcpResource = new URL(`${appPath}/api/mcp`, env.BETTER_AUTH_URL).href;
export const mcpEditScope = "templates:edit";
export const mcpConsentClaim = "neoreport_consent_id";
export const machineKeyScope = z.enum(["render", "batch"]);
export const machineKeyNameMaxLength = 100;
export const machineKeyConfigIds = { render: "default", batch: "batch" } as const;

const machineKeys = apiKey(
  Object.values(machineKeyConfigIds).map((configId) => ({
    configId,
    defaultPrefix: "nr_",
    requireName: true,
    maximumNameLength: machineKeyNameMaxLength,
    enableSessionForAPIKeys: false,
    rateLimit: { enabled: false },
  })),
);

const oauthCodeValue = z.looseObject({
  type: z.literal("authorization_code"),
  userId: z.string().min(1),
  query: z.looseObject({ client_id: z.string().min(1), scope: z.string().optional() }),
  resource: z.array(z.string()).optional(),
  referenceId: z.string().optional(),
});

function parseOAuthCode(value: string) {
  try {
    const parsed = oauthCodeValue.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
  } catch {
    return undefined;
  }
}

export async function hasMcpConsent(userId: string, clientId: string, consentId: string | undefined): Promise<boolean> {
  const [consent] = await database
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.userId, userId),
        eq(oauthConsent.clientId, clientId),
        arrayContains(oauthConsent.scopes, [mcpEditScope]),
        consentId === undefined
          ? notExists(
              database
                .select({ userId: mcpRevocation.userId })
                .from(mcpRevocation)
                .where(and(eq(mcpRevocation.userId, userId), eq(mcpRevocation.clientId, clientId))),
            )
          : eq(oauthConsent.id, consentId),
      ),
    )
    .limit(1);
  return consent !== undefined;
}

const ac = createAccessControl({ administration: actions });
const organizationRoles = organization({
  ac,
  dynamicAccessControl: { enabled: true },
  roles: Object.fromEntries(
    Object.entries(systemRoles).map(([name, permissions]) => [name, ac.newRole({ administration: permissions })]),
  ),
});

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL,
  advanced: { defaultCookieAttributes: { path: appPath || "/" } },
  database: drizzleAdapter(database, { provider: "pg" }),
  account: { accountLinking: { enabled: false } },
  databaseHooks: {
    user: { create: { after: (user) => provisionMembership(database, user.id) } },
    session: {
      create: {
        after: async (session, ctx) => {
          if (ctx?.path !== "/callback/:id" || ctx.params?.id !== "oidc") return;
          await writeAudit(database, {
            actorId: session.userId,
            action: "login",
            channel: "browser",
            outcome: "succeeded",
          }).catch(() => ctx.context.logger.error("Could not record browser login"));
        },
      },
    },
    verification: {
      create: {
        before: async (verification) => {
          const code = parseOAuthCode(verification.value);
          if (!code) return;
          const { userId, query, resource: resources } = code;
          const scopes = query.scope?.split(" ").filter(Boolean);
          const [consent] = await database
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .where(
              and(
                eq(oauthConsent.userId, userId),
                eq(oauthConsent.clientId, query.client_id),
                scopes?.length ? arrayContains(oauthConsent.scopes, scopes) : undefined,
                resources?.length ? arrayContains(oauthConsent.resources, resources) : undefined,
              ),
            )
            .limit(1);
          if (!consent) return false;
          // WHY: Better Auth carries referenceId from authorization codes through refresh token rotation
          return { data: { value: JSON.stringify({ ...code, referenceId: consent.id }) } };
        },
        after: async (verification, ctx) => {
          // UPSTREAM: Better Auth dispatches consent code issuance through the authorize endpoint
          if (!ctx?.request || new URL(ctx.request.url).pathname !== `${appPath}/api/auth/oauth2/consent`) return;
          const code = parseOAuthCode(verification.value);
          if (!code?.referenceId) return;
          await writeAudit(database, {
            actorId: code.userId,
            action: "mcp.authorize",
            channel: "mcp",
            outcome: "succeeded",
            objectId: code.referenceId,
          }).catch(() => ctx.context.logger.error("Could not record MCP authorization"));
        },
      },
    },
  },
  // WHY: MCP clients get tokens from /oauth2/token with consent; the JWT plugin's session-to-JWT route would skip it
  disabledPaths: ["/token", ...Object.values(machineKeys.endpoints).flatMap(({ path }) => (path ? [path] : []))],
  plugins: [
    machineKeys,
    genericOAuth({
      config: [
        {
          providerId: "oidc",
          discoveryUrl: env.OIDC_DISCOVERY_URL,
          requireIdTokenVerification: true,
          accountSubject: async ({ profile, tokens }) => {
            if (!tokens.idToken) throw new Error("Missing OIDC ID token");
            // INVARIANT: Better Auth verifies the ID token against discovery before accountSubject runs.
            const { payload } = decode(tokens.idToken);
            const { sub, exp, iss } = z
              .object({ iss: z.literal(env.OIDC_ISSUER), sub: z.string().min(1), exp: z.number().int().positive() })
              .parse(payload);
            if (profile.sub !== sub) throw new Error("Inconsistent OIDC subject");
            const expiry = new Date(Math.min(exp * 1000, tokens.accessTokenExpiresAt?.getTime() ?? Infinity));
            await confirmGroups(database, iss, sub, profile.groups ?? payload.groups, expiry);
            return oidcIdentity(iss, sub);
          },
          clientId: env.OIDC_CLIENT_ID,
          clientSecret: env.OIDC_CLIENT_SECRET,
          scopes: ["openid", "profile", "email"],
        },
      ],
    }),
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: `${appPath}/anmelden`,
      consentPage: `${appPath}/zugriff`,
      resource: mcpResource,
      scopes: ["openid", "profile", "email", "offline_access", mcpEditScope],
      extensions: [
        {
          claims: {
            accessToken: async ({ user, client, grantType, referenceId }) => {
              if (!user || (grantType !== "authorization_code" && grantType !== "refresh_token")) return {};
              if (!(await hasMcpConsent(user.id, client.clientId, referenceId))) {
                throw new APIError("BAD_REQUEST", {
                  error: "invalid_grant",
                  error_description: "OAuth consent revoked",
                });
              }
              return referenceId ? { [mcpConsentClaim]: referenceId } : {};
            },
          },
        },
      ],
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    // INVARIANT: organization membership is provisioned server-side
    { ...organizationRoles, endpoints: { hasPermission: organizationRoles.endpoints.hasPermission } },
  ],
});

export function handleAuthRequest(request: Request) {
  if (!appPath) return auth.handler(request);
  const url = new URL(request.url);
  url.pathname = `${appPath}${url.pathname}`;
  return auth.handler(new Request(url.href, request));
}
