import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { $ } from "bun";
import { createDatabase, migrateDatabase } from "../../packages/shared/src/db";
import { account, groupMember, localGroup, user } from "../../packages/shared/src/db/schema";
import { oidcIdentity } from "../../apps/api/src/oidc-groups";
import { provisionMembership } from "../../apps/api/src/membership";
import { demoSource } from "../../apps/api/src/test-source";
import realm from "./neoreport-realm.json";

const client = realm.clients.find((item) => item.clientId === "neoreport");
if (!client?.secret) throw new Error("Missing NeoReport demo client");
const issuer = "http://localhost:8180/realms/neoreport";
const databaseUrl = "postgres://neoreport:neoreport@localhost:15433/neoreport";
const db = createDatabase(databaseUrl);
try {
  await migrateDatabase(db);
  await db.insert(localGroup).values({ key: "e2e", name: "Alfresco-Demo" }).onConflictDoNothing();
  const group = await db.query.localGroup.findFirst({ where: (item, { eq }) => eq(item.key, "e2e") });
  if (!group) throw new Error("Missing demo group");
  await Promise.all(
    realm.users.map(({ id, firstName, lastName, email }) =>
      db.transaction(async (tx) => {
        await tx
          .insert(user)
          .values({ id, name: firstName + " " + lastName, email, emailVerified: true })
          .onConflictDoNothing({ target: user.id });
        await tx
          .insert(account)
          .values({ id, userId: id, providerId: "oidc", accountId: oidcIdentity(issuer, id) })
          .onConflictDoNothing({ target: account.id });
        await provisionMembership(tx, id);
        await tx.insert(groupMember).values({ userId: id, groupId: group.id }).onConflictDoNothing();
      }),
    ),
  );
} finally {
  await db.$client.end();
}
const dir = await mkdtemp(join(tmpdir(), "neoreport-alfresco-"));
const templates = join(dir, "templates");
try {
  await $`bun --no-env-file e2e/templates.ts ${templates} alfresco`;
  await $`bun --no-env-file apps/api/src/index.ts`.env({
    ...process.env,
    TMPDIR: dir,
    PORT: "3050",
    BETTER_AUTH_URL: "http://localhost:3050",
    DATABASE_URL: databaseUrl,
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: client.clientId,
    OIDC_CLIENT_SECRET: client.secret,
    TEMPLATE_REPOSITORIES: JSON.stringify([{ ...demoSource, url: pathToFileURL(templates).href }]),
    DMS_ADAPTER: "alfresco",
    ALFRESCO_URL: "http://localhost:8080/alfresco",
    ALFRESCO_APP_URL: "http://localhost:8080",
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}
