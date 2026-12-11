import { createDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const admin = createDatabase(databaseUrl.href);
const databaseName = `neoreport_e2e_dvelop_${crypto.randomUUID().replaceAll("-", "")}`;
await admin.$client.query(`CREATE DATABASE ${databaseName}`);
databaseUrl.pathname = `/${databaseName}`;

try {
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
