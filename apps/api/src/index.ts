import "./check-env";
import { migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";
import { pruneAudit } from "./audit";
import { app } from "./app";
import { boss, batchDms, pdfs } from "./services";
import { loadMissingSources } from "./sources";
import { startBatchWorker } from "./batch";
import { startRenderEvents } from "./events";
import { syncOidcEnvironment } from "./oidc-provider";
import { pruneGroupProofs } from "./oidc-groups";
import { database } from "./db";

const env = parseEnv(process.env);
// WHY: a misspelled variable is ignored, here the missing feature becomes visible
console.log(
  `Settings: DMS ${env.DMS_ADAPTER ?? "off"}, events ${env.RABBITMQ_URL ? "on" : "off"}, sign-in from ${env.OIDC_LOCKED ? "environment" : "administration"}, template repositories from environment ${env.TEMPLATE_REPOSITORIES.length}, PDFs kept ${env.PDF_RETENTION_DAYS} days`,
);
boss.on("error", console.error);

await migrateDatabase(database);
await syncOidcEnvironment(database);
await pruneGroupProofs(database);
setInterval(() => pruneGroupProofs(database).catch(console.error), 60_000).unref();
if (env.AUDIT_RETENTION_DAYS > 0) {
  await pruneAudit(database, env.AUDIT_RETENTION_DAYS);
  setInterval(() => pruneAudit(database, env.AUDIT_RETENTION_DAYS).catch(console.error), 60 * 60 * 1000).unref();
}
await boss.start();
const templatesReady = loadMissingSources().catch(console.error);
setInterval(() => loadMissingSources().catch(console.error), 60_000).unref();
await pdfs.prune();
setInterval(() => pdfs.prune().catch(console.error), 60 * 60 * 1000);
const publishEvent = env.RABBITMQ_URL ? await startRenderEvents(boss, env.RABBITMQ_URL) : undefined;
await startBatchWorker({ boss, database, dms: batchDms, pdfs, publishEvent, templatesReady });
const appPath = env.APP_PATH;
const server = Bun.serve({
  hostname: env.HOST,
  port: env.PORT,
  fetch(request, http) {
    const url = new URL(request.url);
    const mounted = appPath && (url.pathname === appPath || url.pathname.startsWith(`${appPath}/`));
    if (mounted) url.pathname = url.pathname.slice(appPath.length) || "/";
    if (
      url.pathname === "/api/v1/dms/store" ||
      url.pathname.startsWith("/api/v1/dms/dvelop/") ||
      url.pathname.startsWith("/api/v1/admin/dvelop/") ||
      url.pathname.startsWith("/api/v1/admin/templates")
    ) {
      // WHY: DMS operations and Git clones can outlast Bun's idle timeout
      http.timeout(request, 210);
    }
    return app.fetch(mounted ? new Request(url.href, request) : request);
  },
});
console.log(`API listening on ${server.url}`);
// WHY: every update stops the container with SIGTERM, and a batch item cut off here would wait for its expiry
process.once("SIGTERM", () => {
  void Promise.allSettled([server.stop(), boss.stop()]).then(() => process.exit(0));
});
