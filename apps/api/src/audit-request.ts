import { createMiddleware } from "hono/factory";
import { type AuditAction, writeAudit } from "./admin-audit";
import { database } from "./db";
import type { AppEnv } from "./rbac";

const batchChange = /^\/api\/v1\/(?:admin\/)?batches\/([0-9a-f-]{36})\/(retry|cancel)$/i;
const developDocument = /^\/api\/v1\/dms\/dvelop\/[^/]+\/documents$/;
const developExtensions = /^\/api\/v1\/admin\/dvelop\/[^/]+\/extensions$/;

export async function recordAudit(event: Parameters<typeof writeAudit>[1]): Promise<void> {
  try {
    await writeAudit(database, event);
  } catch {
    // INVARIANT: an audit database failure must not replay a completed DMS or Git mutation
    console.error("Could not write audit event", event.action);
  }
}

export const auditV1Requests = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (c.req.method !== "POST") return;
  const path = c.req.path;
  const status = c.res.status;
  const keyId = c.get("apiKeyId");
  const actorId = keyId ?? c.get("user").id;
  const channel = keyId ? "api" : c.get("dvelopHeaders") ? "develop" : "browser";
  const outcome = status < 400 ? "succeeded" : "failed";
  let action: AuditAction;
  let objectId: string | null | undefined;

  const responseId = async (field: "renderId" | "batchId" | "commitSha") => {
    const payload: unknown = await c.res
      .clone()
      .json()
      .catch(() => undefined);
    const value =
      typeof payload === "object" && payload !== null && field in payload
        ? (payload as Record<string, unknown>)[field]
        : undefined;
    return typeof value === "string" && /^[0-9a-f-]{36,64}$/i.test(value) ? value : undefined;
  };

  const batch = batchChange.exec(path);
  if (batch) {
    action = batch[2] === "retry" ? "batch.retry" : "batch.cancel";
    objectId = batch[1];
  } else if (path === "/api/v1/batches") {
    action = "batch.create";
    objectId = await responseId("batchId");
  } else if (path === "/api/v1/render") {
    action = "render";
    objectId = c.res.headers.get("X-Render-Id");
  } else if (path === "/api/v1/admin/templates" || /^\/api\/v1\/admin\/templates\/[^/]+\/sync$/.test(path)) {
    action = "repo.sync";
    objectId = [c.get("auditRepository"), await responseId("commitSha")].filter(Boolean).join("/") || undefined;
  } else if (path === "/api/v1/dms/store" || developDocument.test(path)) {
    action = c.get("auditDmsVersion") ? "dms.version" : "dms.store";
    objectId = await responseId("renderId");
  } else if (developExtensions.test(path)) {
    action = "develop.extensions";
  } else {
    return;
  }

  await recordAudit({ actorId, action, channel, outcome, objectId });
});
