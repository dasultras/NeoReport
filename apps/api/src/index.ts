import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";
import { pruneAudit } from "./admin-audit";
import { app, boss, batchDms, pdfs } from "./app";
import { startBatchWorker } from "./batch";
import { database } from "./db";
import { loadTemplateRepo } from "./templates";

const env = parseEnv(process.env);
boss.on("error", console.error);

await migrateDatabase(database);
if (env.AUDIT_RETENTION_DAYS > 0) {
  await pruneAudit(database, env.AUDIT_RETENTION_DAYS);
  setInterval(() => pruneAudit(database, env.AUDIT_RETENTION_DAYS).catch(console.error), 60 * 60 * 1000).unref();
}
await boss.start();
const templatesDir = join(tmpdir(), "neoreport-templates");
await rm(templatesDir, { recursive: true, force: true });
const templates = await loadTemplateRepo(env, templatesDir);
console.log(`Templates ${[...templates.templates.keys()].join(", ")} at ${templates.commitSha}`);
await pdfs.prune();
setInterval(() => pdfs.prune().catch(console.error), 60 * 60 * 1000);
await startBatchWorker({ boss, database, dms: batchDms, pdfs });
const appPath = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : undefined;
const server = Bun.serve({
  hostname: env.HOST,
  port: env.PORT,
  fetch(request, http) {
    const url = new URL(request.url);
    const mounted = appPath && (url.pathname === appPath || url.pathname.startsWith(`${appPath}/`));
    if (mounted) url.pathname = url.pathname.slice(appPath.length) || "/";
    if (
      url.pathname.startsWith("/api/v1/dms/dvelop/") ||
      url.pathname.startsWith("/api/v1/admin/dvelop/") ||
      url.pathname === "/api/v1/admin/templates/sync"
    ) {
      // WHY: DMS operations and Git clones can outlast Bun's idle timeout
      http.timeout(request, 210);
    }
    return app.fetch(mounted ? new Request(url.href, request) : request);
  },
});
console.log(`API listening on ${server.url}`);
