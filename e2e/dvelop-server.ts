import { oidcIdentity } from "../apps/api/src/oidc-groups";
import { provisionMembership } from "../apps/api/src/membership";
import { user, account } from "../packages/shared/src/db/schema";
import { createDatabase, migrateDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const admin = createDatabase(databaseUrl.href);
const databaseName = `neoreport_e2e_dvelop_${crypto.randomUUID().replaceAll("-", "")}`;
await admin.$client.query(`CREATE DATABASE ${databaseName}`);
databaseUrl.pathname = `/${databaseName}`;

try {
  const env = parseEnv(process.env);
  if (env.DMS_ADAPTER !== "dvelop") throw new Error("Missing d.velop configuration");
  const db = createDatabase(databaseUrl.href);
  try {
    await migrateDatabase(db);
    const userId = "neoreport-dev-alice";
    await db
      .insert(user)
      .values({ id: userId, name: "Alice Example", email: "alice@neoreport.local", emailVerified: true });
    await db.insert(account).values([
      { id: userId, userId, providerId: "oidc", accountId: oidcIdentity(env.OIDC_ISSUER, userId) },
      {
        id: new URL(env.DVELOP_BASE_URL).origin + "/identityprovider/scim/u-ada",
        userId,
        providerId: "dvelop",
        accountId: "u-ada",
      },
    ]);
    await provisionMembership(db, userId);
    process.env.OIDC_ISSUER = env.OIDC_ISSUER;
    process.env.BOOTSTRAP_ADMIN_SUBJECT = userId;
  } finally {
    await db.$client.end();
  }
  const api = Bun.spawn([process.execPath, "--no-env-file", "apps/api/src/index.ts"], {
    env: { ...process.env, DATABASE_URL: databaseUrl.href },
    stdout: "inherit",
    stderr: "inherit",
  });
  process.on("SIGTERM", () => api.kill());
  process.exitCode = await api.exited;
} finally {
  await admin.$client.query(`DROP DATABASE ${databaseName}`);
  await admin.$client.end();
}
