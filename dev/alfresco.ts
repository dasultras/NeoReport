import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { $ } from "bun";
import realm from "./alfresco/neoreport-realm.json";

const client = realm.clients.find((item) => item.clientId === "neoreport");
if (!client?.secret) throw new Error("Missing NeoReport demo client");
const dir = await mkdtemp(join(tmpdir(), "neoreport-alfresco-"));
const templates = join(dir, "templates");
try {
  await $`bun --no-env-file e2e/templates.ts ${templates} alfresco`;
  await $`bun --no-env-file apps/api/src/index.ts`.env({
    ...process.env,
    TMPDIR: dir,
    PORT: "3050",
    BETTER_AUTH_URL: "http://localhost:3050",
    DATABASE_URL: "postgres://neoreport:neoreport@localhost:15433/neoreport",
    OIDC_ISSUER: "http://localhost:8180/realms/neoreport",
    OIDC_CLIENT_ID: client.clientId,
    OIDC_CLIENT_SECRET: client.secret,
    GIT_REPO_URL: pathToFileURL(templates).href,
    DMS_ADAPTER: "alfresco",
    ALFRESCO_URL: "http://localhost:8080/alfresco",
    ALFRESCO_APP_URL: "http://localhost:8080",
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}
