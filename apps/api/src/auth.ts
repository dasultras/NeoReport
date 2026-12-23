import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { z } from "@hono/zod-openapi";
import {
  mcpRevocation,
  oauthConsent,
  oidcChallenge,
  account,
  organization as organizations,
  session as sessions,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { decode } from "hono/jwt";
import { APIError } from "better-auth/api";
import { genericOAuth, jwt, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { and, arrayContains, eq, notExists, gt, isNull, sql } from "drizzle-orm";
import { claimAdmin } from "./admin-setup";
import { writeAudit } from "./audit";
import { database } from "./db";
import { authProvider, challengeDigest, oidcProvider, pendingProvider } from "./oidc-provider";
import { confirmGroups, oidcIdentity } from "./oidc-groups";
import { actions, defaultOrganization, membership, provisionMembership, systemRoles } from "./membership";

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

function oidcPlugin(provider: Awaited<ReturnType<typeof authProvider>>, proof = false) {
  return genericOAuth({
    config: [
      {
        providerId: "oidc",
        prompt: proof ? "login" : undefined,
        discoveryUrl: provider.discoveryUrl,
        requireIdTokenVerification: true,
        accountSubject: async ({ profile, tokens }) => {
          if (!tokens.idToken) throw new Error("Missing OIDC ID token");
          // INVARIANT: Better Auth verifies the ID token against discovery before accountSubject runs.
          const { payload } = decode(tokens.idToken);
          const { sub, exp, iss } = z
            .object({ iss: z.literal(provider.issuer), sub: z.string().min(1), exp: z.number().int().positive() })
            .parse(payload);
          if (profile.sub !== sub) throw new Error("Inconsistent OIDC subject");
          const expiry = new Date(Math.min(exp * 1000, tokens.accessTokenExpiresAt?.getTime() ?? Infinity));
          if (!proof) {
            if ((await oidcProvider(database)).revision !== provider.revision) throw new Error("OIDC provider changed");
            await confirmGroups(database, iss, sub, profile.groups ?? payload.groups, expiry);
          }
          return oidcIdentity(iss, sub);
        },
        clientId: provider.clientId,
        clientSecret: provider.clientSecret,
        scopes: ["openid", "profile", "email"],
      },
    ],
  });
}

const authOptions = {
  secret: env.BETTER_AUTH_SECRET,
  baseURL,
  advanced: { defaultCookieAttributes: { path: appPath || "/" } },
  database: drizzleAdapter(database, { provider: "pg" }),
  account: { accountLinking: { enabled: false } },
  databaseHooks: {
    user: { create: { after: (user) => provisionMembership(database, user.id) } },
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
} satisfies BetterAuthOptions;

function createAuth(provider: Awaited<ReturnType<typeof authProvider>>) {
  return betterAuth({
    ...authOptions,
    databaseHooks: {
      ...authOptions.databaseHooks,
      session: {
        create: {
          after: async (session, ctx) => {
            if (ctx?.path !== "/callback/:id" || ctx.params?.id !== "oidc") return;
            if ((await oidcProvider(database)).revision !== provider.revision) {
              await database.delete(sessions).where(eq(sessions.id, session.id));
              throw new APIError("UNAUTHORIZED");
            }
            if (env.BOOTSTRAP_ADMIN_SUBJECT) await claimAdmin(database, session.userId);
            await writeAudit(database, {
              actorId: session.userId,
              action: "login",
              channel: "browser",
              outcome: "succeeded",
            }).catch(() => ctx.context.logger.error("Could not record browser login"));
          },
        },
      },
    },
    plugins: [
      machineKeys,
      oidcPlugin(provider),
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
}

export const auth = createAuth({
  revision: null,
  issuer: env.OIDC_ISSUER,
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
  discoveryUrl: env.OIDC_DISCOVERY_URL,
});

let cached: { revision: string; instance: typeof auth } | undefined;
export async function oidcAuth() {
  if (env.OIDC_LOCKED) return auth;
  const settings = await oidcProvider(database);
  if (!settings.revision) return auth;
  if (cached?.revision !== settings.revision)
    cached = { revision: settings.revision, instance: createAuth(await authProvider(settings)) };
  return cached.instance;
}

export async function handleAuthRequest(request: Request) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === "/api/auth/oidc-link") return beginProof(request);
  url.pathname = `${appPath}${url.pathname}`;
  const mounted = appPath ? new Request(url.href, request) : request;
  const state = url.searchParams.get("state");
  if (pathname === "/api/auth/callback/oidc" && state) {
    const proof = await finishProof(mounted, state);
    if (proof) return proof;
  }
  return (await oidcAuth()).handler(mounted);
}

function proofAuth(provider: Awaited<ReturnType<typeof authProvider>>) {
  let identity: string | undefined;
  // INVARIANT: the second login uses a separate cookie namespace and never writes to the application database.
  const instance = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    advanced: { cookiePrefix: "oidc-proof", defaultCookieAttributes: { path: appPath || "/" } },
    account: { storeStateStrategy: "cookie", accountLinking: { enabled: false } },
    databaseHooks: {
      account: {
        create: {
          after: async (row) => {
            identity = row.accountId;
          },
        },
      },
    },
    plugins: [oidcPlugin(provider, true)],
  });
  return { instance, identity: () => identity };
}

const startProof = z.union([
  z.strictObject({ revision: z.uuid() }),
  z.strictObject({ recovery: z.string().length(64) }),
]);
async function beginProof(request: Request) {
  if (
    request.method !== "POST" ||
    !request.headers.get("content-type")?.startsWith("application/json") ||
    (request.headers.has("origin") && request.headers.get("origin") !== new URL(env.BETTER_AUTH_URL).origin)
  )
    return new Response(null, { status: 403 });
  const input = startProof.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  const forbidden = new Response(null, { status: 403 });
  let userId: string;
  let revision: string | undefined;
  let sessionId: string | undefined;
  let expiresAt = new Date(Date.now() + 300000);
  if ("recovery" in input.data) {
    const [ticket] = await database
      .delete(oidcChallenge)
      .where(
        and(
          eq(oidcChallenge.digest, challengeDigest(input.data.recovery)),
          eq(oidcChallenge.purpose, "recovery"),
          gt(oidcChallenge.expiresAt, sql`now()`),
        ),
      )
      .returning();
    if (!ticket || (await membership(ticket.userId, database))?.role !== "admin") return forbidden;
    userId = ticket.userId;
    expiresAt = ticket.expiresAt;
  } else {
    const login = await auth.api.getSession({ headers: request.headers });
    if (!login) return forbidden;
    revision = input.data.revision;
    userId = login.user.id;
    sessionId = login.session.id;
  }
  const settings = revision ? await pendingProvider(database) : await oidcProvider(database);
  if (!settings || (revision && settings.revision !== revision)) return forbidden;
  const provider = await authProvider(settings);
  const { instance } = proofAuth(provider);
  const started = await instance.api
    .signInSocial({
      body: { provider: "oidc", callbackURL: appPath + "/", disableRedirect: true },
      headers: request.headers,
      returnHeaders: true,
    })
    .catch(() => undefined);
  if (!started?.response.url) return new Response(null, { status: 502 });
  const state = new URL(started.response.url).searchParams.get("state");
  if (!state) return forbidden;
  await database.insert(oidcChallenge).values({
    digest: challengeDigest(state),
    userId,
    sessionId,
    revision,
    expiresAt,
    purpose: revision ? "link" : "redeem",
  });
  started.headers.set("Cache-Control", "no-store");
  return Response.json({ url: started.response.url }, { headers: started.headers });
}

function proofRedirect(path: string) {
  return Response.redirect(new URL(appPath + path, env.BETTER_AUTH_URL).href, 303);
}

async function finishProof(request: Request, state: string) {
  const digest = challengeDigest(state);
  const challenge = await database.query.oidcChallenge.findFirst({
    where: and(
      eq(oidcChallenge.digest, digest),
      isNull(oidcChallenge.identity),
      gt(oidcChallenge.expiresAt, sql`now()`),
    ),
  });
  if (!challenge || challenge.purpose === "recovery") return;
  const { userId, sessionId, revision } = challenge;
  const recovery = challenge.purpose === "redeem";
  const failure = proofRedirect("/anmelden?error=oidc_link");
  if (!recovery && (await auth.api.getSession({ headers: request.headers }))?.session.id !== sessionId) return failure;
  const settings = recovery ? await oidcProvider(database) : await pendingProvider(database);
  if (!settings || (!recovery && settings.revision !== revision)) return failure;
  const provider = await authProvider(settings);
  const proof = proofAuth(provider);
  await proof.instance.handler(request);
  const identity = proof.identity();
  const success = await database.transaction(async (tx) => {
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, defaultOrganization.slug))
      .for("update");
    const [valid] = await tx
      .delete(oidcChallenge)
      .where(
        and(eq(oidcChallenge.digest, digest), isNull(oidcChallenge.identity), gt(oidcChallenge.expiresAt, sql`now()`)),
      )
      .returning();
    if (!valid) return false;
    const access = await membership(userId, tx);
    const audit = async (destination?: string) => {
      await writeAudit(tx, {
        actorId: userId,
        channel: "browser",
        action: recovery ? "oidc.recovery.redeem" : "oidc.link",
        objectId: provider.issuer,
        outcome: destination ? "succeeded" : "failed",
      });
      return destination;
    };
    if (!identity || !access || (recovery && access.role !== "admin")) return audit();
    await tx.execute(sql`LOCK TABLE ${account} IN SHARE ROW EXCLUSIVE MODE`);
    const assigned = await tx.query.account.findFirst({
      where: and(eq(account.providerId, "oidc"), eq(account.accountId, identity)),
    });
    if (assigned && assigned.userId !== userId) return audit();
    if (recovery) {
      if (!assigned)
        await tx.insert(account).values({ id: crypto.randomUUID(), accountId: identity, providerId: "oidc", userId });
      await tx.delete(sessions).where(eq(sessions.userId, userId));
    } else {
      if (
        !revision ||
        !sessionId ||
        !(await tx.query.session.findFirst({
          where: and(eq(sessions.id, sessionId), gt(sessions.expiresAt, sql`now()`)),
        }))
      )
        return audit();
      const other = await tx.query.oidcChallenge.findFirst({ where: eq(oidcChallenge.identity, identity) });
      if (other && other.userId !== userId) return audit();
      await tx.delete(oidcChallenge).where(and(eq(oidcChallenge.revision, revision), eq(oidcChallenge.userId, userId)));
      await tx.insert(oidcChallenge).values({ ...valid, identity, expiresAt: new Date(Date.now() + 86400000) });
    }
    return audit(recovery ? "/anmelden" : access.role === "admin" ? "/verwaltung/zugaenge" : "/anmelden?oidc=linked");
  });
  return success ? proofRedirect(success) : failure;
}
