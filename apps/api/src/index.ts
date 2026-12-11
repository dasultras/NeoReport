import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";
import { app, boss, dms, pdfs } from "./app";
import { startBatchWorker } from "./batch";
import { database } from "./db";
import { loadTemplateRepo } from "./templates";

const env = parseEnv(process.env);
boss.on("error", console.error);

await migrateDatabase(database);
await boss.start();
const templatesDir = join(tmpdir(), "neoreport-templates");
await rm(templatesDir, { recursive: true, force: true });
const templates = await loadTemplateRepo(env, templatesDir);
console.log(`Templates ${[...templates.templates.keys()].join(", ")} at ${templates.commitSha}`);
await pdfs.prune();
setInterval(() => pdfs.prune().catch(console.error), 60 * 60 * 1000);
await startBatchWorker({ boss, database, dms, pdfs });
const server = Bun.serve({ hostname: env.HOST, port: env.PORT, fetch: app.fetch });
console.log(`API listening on ${server.url}`);
