import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { parseEnv } from "@neoreport/shared/env";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth, jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { database } from "./db";

const env = parseEnv(process.env);

export const mcpResource = new URL("/api/mcp", env.BETTER_AUTH_URL).href;

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  database: drizzleAdapter(database, { provider: "pg" }),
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
    mcp({ loginPage: "/anmelden", consentPage: "/zugriff", resource: mcpResource }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    // WHY: one instance per customer, so roles live in one server-managed default organization
    organization({
      roles: { admin: adminAc, member: memberAc, reader: memberAc },
      allowUserToCreateOrganization: false,
    }),
  ],
});
