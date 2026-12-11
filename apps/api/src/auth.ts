import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { parseEnv } from "@neoreport/shared/env";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth, jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { database } from "./db";
import { provisionMembership } from "./rbac";

const env = parseEnv(process.env);
const appPath = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "";
const baseURL = appPath ? new URL(`${appPath}/api/auth`, env.BETTER_AUTH_URL).href : env.BETTER_AUTH_URL;

export const mcpResource = new URL(`${appPath}/api/mcp`, env.BETTER_AUTH_URL).href;

const organizationRoles = organization({ roles: { admin: adminAc, member: memberAc, reader: memberAc } });

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL,
  advanced: { defaultCookieAttributes: { path: appPath || "/" } },
  database: drizzleAdapter(database, { provider: "pg" }),
  account: { accountLinking: { enabled: false } },
  databaseHooks: {
    user: { create: { after: (user) => provisionMembership(database, user.id) } },
  },
  // WHY: MCP clients get tokens from /oauth2/token with consent; the JWT plugin's session-to-JWT route would skip it
  disabledPaths: ["/token"],
  plugins: [
    genericOAuth({
      config: [
        {
          providerId: "oidc",
          discoveryUrl: env.OIDC_DISCOVERY_URL,
          clientId: env.OIDC_CLIENT_ID,
          clientSecret: env.OIDC_CLIENT_SECRET,
          scopes: ["openid", "profile", "email"],
        },
      ],
    }),
    jwt({ disableSettingJwtHeader: true }),
    mcp({ loginPage: `${appPath}/anmelden`, consentPage: `${appPath}/zugriff`, resource: mcpResource }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    // INVARIANT: organization membership is provisioned server-side
    { ...organizationRoles, endpoints: {} },
  ],
});

export function handleAuthRequest(request: Request) {
  if (!appPath) return auth.handler(request);
  const url = new URL(request.url);
  url.pathname = `${appPath}${url.pathname}`;
  return auth.handler(new Request(url.href, request));
}
