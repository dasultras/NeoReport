import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";

const env = parseEnv(process.env);
if (
  process.env.NODE_ENV !== "production" &&
  !process.env.DATABASE_URL &&
  !env.OIDC_LOCKED &&
  process.env.TEMPLATE_REPOSITORIES === undefined
) {
  const owner = createDatabase(env.DATABASE_URL);
  const url = new URL(env.DATABASE_URL);
  const name = "neoreport_dev";
  url.pathname = "/" + name;
  try {
    const { rowCount } = await owner.$client.query("SELECT FROM pg_database WHERE datname = $1", [name]);
    if (!rowCount) await owner.$client.query(`CREATE DATABASE ${name}`);
  } finally {
    await owner.$client.end();
  }
  process.env.DATABASE_URL = url.href;
  const { database } = await import("./db");
  const { seedDemo } = await import("./dev-seed");
  await migrateDatabase(database);
  process.env.TEMPLATE_REPOSITORIES = JSON.stringify(
    await seedDemo(database, join(import.meta.dir, "../../../data/dev")),
  );
}

await import("./index");
