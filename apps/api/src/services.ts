import { createAlfrescoAdapter } from "@neoreport/adapter-alfresco";
import { createPaperlessAdapter } from "@neoreport/adapter-paperless";
import { parseEnv } from "@neoreport/shared/env";
import { PgBoss } from "pg-boss";
import { oidcAuth } from "./auth";
import { database } from "./db";
import { currentOidcIdentity } from "./oidc-groups";
import { oidcProvider } from "./oidc-provider";
import { createPdfStore } from "./pdf-store";

const env = parseEnv(process.env);
export const boss = new PgBoss(env.DATABASE_URL);
export const pdfs = createPdfStore(env);
const alfresco =
  env.DMS_ADAPTER === "alfresco"
    ? createAlfrescoAdapter({
        baseUrl: env.ALFRESCO_URL,
        appUrl: env.ALFRESCO_APP_URL,
        accessToken: async (headers: Headers) => {
          const configured = await oidcAuth();
          const accounts = await configured.api.listUserAccounts({ headers });
          const { issuer } = await oidcProvider(database);
          const account = accounts.find(
            ({ providerId, accountId }) => providerId === "oidc" && currentOidcIdentity(accountId, issuer),
          );
          if (!account) throw new Error("Missing OIDC account");
          const { accessToken } = await configured.api.getAccessToken({ headers, body: { accountId: account.id } });
          if (!accessToken) throw new Error("Missing Alfresco access token");
          return accessToken;
        },
      })
    : undefined;
export const batchDms =
  env.DMS_ADAPTER === "paperless"
    ? createPaperlessAdapter({ baseUrl: env.PAPERLESS_URL, token: env.PAPERLESS_TOKEN })
    : undefined;
export const adapter = alfresco ?? batchDms;
