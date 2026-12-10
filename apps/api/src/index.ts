import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";
import { PgBoss } from "pg-boss";
import { app } from "./app";
import { database } from "./db";
import { loadTemplateRepo } from "./templates";

const env = parseEnv(process.env);
const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", console.error);

await migrateDatabase(database);
await boss.start();
const templatesDir = join(tmpdir(), "neoreport-templates");
await rm(templatesDir, { recursive: true, force: true });
const templates = await loadTemplateRepo(env, templatesDir);
console.log(`Templates ${[...templates.templates.keys()].join(", ")} at ${templates.commitSha}`);
const server = Bun.serve({ hostname: env.HOST, port: env.PORT, fetch: app.fetch });
console.log(`API listening on ${server.url}`);
