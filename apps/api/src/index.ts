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
const appPath = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : undefined;
const server = Bun.serve({
  hostname: env.HOST,
  port: env.PORT,
  fetch(request, http) {
    if (!appPath) return app.fetch(request);
    const url = new URL(request.url);
    const mounted = url.pathname === appPath || url.pathname.startsWith(`${appPath}/`);
    if (mounted) url.pathname = url.pathname.slice(appPath.length) || "/";
    if (url.pathname.startsWith("/api/v1/dms/dvelop/") || url.pathname.startsWith("/api/v1/admin/dvelop/")) {
      // WHY: synchronous storage includes multiple DMS calls and a Typst render
      http.timeout(request, 210);
    }
    return app.fetch(mounted ? new Request(url.href, request) : request);
  },
});
console.log(`API listening on ${server.url}`);
