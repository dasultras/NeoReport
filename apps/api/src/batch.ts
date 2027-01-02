import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import { apikey, render as renders, renderStatus } from "@neoreport/shared/db/schema";
import {
  type DmsAdapter,
  DmsTaskFailedError,
  DmsUploadUnknownError,
  extractDmsProperties,
} from "@neoreport/shared/dms";
import { type SQL, and, asc, count, desc, eq, inArray, isNotNull, max, min, sql } from "drizzle-orm";
import { bodyLimit } from "hono/body-limit";
import { fromDrizzle, type Job, type PgBoss } from "pg-boss";
import { hashOperation } from "./dms-documents";
import { errorMessage, errorSchema } from "./errors";
import type { PublishRenderEvent, RenderEvent } from "./events";
import { type PdfStore, PdfTooLargeError, pdfHeaders } from "./pdf-store";
import { machineKeyConfigIds } from "./auth";
import { type AppEnv, renderOwner, requireAction, requireWriter } from "./rbac";
import { membership, canWrite } from "./membership";
import { auditAccess } from "./audit";
import { configuredSources } from "./sources";
import { activeGroups, usableTemplate } from "./template-access";
import { payloadMaxBytes, render, templateRepos, validatePayload } from "./templates";

const queue = "batch-render";
const deadLetterQueue = "batch-render-failed";
const retryLimit = 3;
// WHY: an item cut off by a crash starts again after this time, which must outlast one render and one Paperless upload
const expireInSeconds = 300;

type BatchJob = { renderId: string; payload: Record<string, unknown> };
type BatchDeps = {
  boss: PgBoss;
  database: AppDatabase;
  dms?: DmsAdapter;
  pdfs: PdfStore;
  publishEvent?: PublishRenderEvent;
  templatesReady?: Promise<void>;
};

async function batchTemplate(
  db: Pick<AppDatabase, "select" | "insert">,
  row: Pick<typeof renders.$inferSelect, "userId" | "apiKeyId" | "templateRepoId" | "templateId">,
) {
  const access = await membership(row.userId, db);
  if (!access || !canWrite(access.role)) return;
  if (row.apiKeyId) {
    const [key] = await db
      .select({ expiry: apikey.expiresAt })
      .from(apikey)
      .where(
        and(
          eq(apikey.id, row.apiKeyId),
          eq(apikey.referenceId, row.userId),
          eq(apikey.enabled, true),
          eq(apikey.configId, machineKeyConfigIds.batch),
        ),
      );
    if (!key || (key.expiry && key.expiry <= new Date())) return;
  }
  const repo = templateRepos.get(row.templateRepoId);
  const groups = await activeGroups(db, row.userId);
  const template = usableTemplate(repo, row.templateId, groups);
  await auditAccess(db, groups, row.apiKeyId ?? row.userId, "system");
  if (repo && template) return { repo, template };
}

export async function runBatchItem(
  { database, dms, pdfs, publishEvent }: Omit<BatchDeps, "boss">,
  { renderId, payload }: BatchJob,
): Promise<void> {
  const [row] = await database.select().from(renders).where(eq(renders.id, renderId));
  if (!row?.batchId || row.status !== "pending") return;
  const { batchId, templateRepoId, templateId, fileName } = row;
  const finish = (values: Partial<typeof renders.$inferInsert>) =>
    database.transaction(async (tx) => {
      const updated = await tx
        .update(renders)
        .set(values)
        .where(and(eq(renders.id, renderId), eq(renders.status, "pending")))
        .returning({ id: renders.id });
      if (values.status !== "succeeded" || updated.length === 0) return;
      await publishEvent?.(
        { batchId, renderId, templateRepoId, templateId, status: values.status, fileName },
        fromDrizzle(tx, sql),
      );
    });
  // INVARIANT: until the document exists, dmsObjectId holds the DMS task ID, or the render ID while the outcome of the
  // upload is unknown. Both rule out another upload.
  let upload = row.dmsObjectId;
  try {
    const allowed = await batchTemplate(database, row);
    if (!allowed) throw new Error("Template unavailable");
    const { repo, template } = allowed;
    if (row.target === "download") {
      await pdfs.write(row.id, await render(repo, template, payload));
      await finish({ status: "succeeded", error: null, commitSha: repo.commitSha });
      return;
    }
    if (!dms) throw new Error("No DMS configured");
    const headers = new Headers();
    const repositoryId = row.dmsRepositoryId ?? undefined;
    // INVARIANT: an earlier attempt may have stored the PDF before failing, so the uniqueTag decides first
    const stored =
      (await dms.findByUniqueTag(headers, row.id, repositoryId)) ??
      (upload && upload !== row.id ? await dms.waitForDocument?.(upload) : undefined);
    if (stored) {
      await finish({ status: "succeeded", error: null, dmsObjectId: stored.objectId, dmsVersionId: stored.versionId });
      return;
    }
    if (upload) {
      throw new DmsUploadUnknownError(
        "The DMS has not confirmed the upload. A retry after two minutes sends it again.",
      );
    }
    const pdf = await render(repo, template, payload);
    await finish({ dmsObjectId: row.id });
    const request = {
      templateRepoId,
      templateId,
      schema: template.schema,
      renderId: row.id,
      target: "create" as const,
      fileName: row.fileName,
      pdf,
      properties: extractDmsProperties(template.schema, payload),
      repositoryId,
      parentId: row.dmsParentId ?? undefined,
    };
    const created = await dms.store(headers, request, async (taskId) => {
      upload = taskId;
      await finish({ dmsObjectId: taskId });
    });
    await finish({
      status: "succeeded",
      error: null,
      commitSha: repo.commitSha,
      dmsObjectId: created.objectId,
      dmsVersionId: created.versionId,
    });
  } catch (error) {
    if (error instanceof DmsUploadUnknownError) upload ??= row.id;
    if (error instanceof DmsTaskFailedError) upload = null;
    await finish({ error: errorMessage(error), dmsObjectId: upload });
    throw error;
  }
}

export async function startBatchWorker(deps: BatchDeps): Promise<void> {
  await deps.boss.createQueue(deadLetterQueue);
  await deps.boss.createQueue(queue, { retryLimit, retryDelay: 2, retryBackoff: true, deadLetter: deadLetterQueue });
  // WHY: createQueue leaves the settings of an existing queue unchanged
  await deps.boss.updateQueue(queue, { expireInSeconds });
  await deps.boss.work(queue, { perJobResults: true, burstWhenBatchFull: true }, async ([job]: Job<BatchJob>[]) => {
    if (!job) return [];
    // WHY: until their templates are loaded, items only fail and use up their retries
    await deps.templatesReady;
    try {
      await runBatchItem(deps, job.data);
      return [{ id: job.id, status: "completed" }];
    } catch (error) {
      return [{ id: job.id, status: error instanceof PdfTooLargeError ? "deadletter" : "failed", output: error }];
    }
  });
  await deps.boss.work(
    deadLetterQueue,
    { transactional: true, burstWhenBatchFull: true },
    async ([job]: Job<BatchJob>[], tx) => {
      if (!job) return;
      const { rows } = await tx.executeSql(
        `UPDATE render SET status = 'failed', error = COALESCE(error, $2), updated_at = now() WHERE id = $1 AND status = 'pending'
       RETURNING batch_id AS "batchId", id AS "renderId", template_repo_id AS "templateRepoId", template_id AS "templateId", status, file_name AS "fileName"`,
        [job.data.renderId, "Render job stopped before finishing"],
      );
      const [failed]: RenderEvent[] = rows;
      if (failed) await deps.publishEvent?.(failed, tx);
    },
  );
}

const batchParams = z.object({ batchId: z.uuid() });
const summarySchema = z.object({
  batchId: z.uuid(),
  templateRepoId: z.string(),
  templateId: z.string(),
  target: z.enum(["download", "create"]),
  dms: z.string().nullable(),
  total: z.number().int(),
  pending: z.number().int(),
  succeeded: z.number().int(),
  failed: z.number().int(),
  cancelled: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const itemStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(renderStatus.enumValues),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const createBatchRoute = createRoute({
  method: "post",
  path: "/api/v1/batches",
  middleware: [bodyLimit({ maxSize: 5 * 1024 * 1024 }), requireWriter] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            batchId: z.uuid().toLowerCase().optional().openapi({
              description: "Generate an ID before the first request and reuse it for retries of the same batch.",
            }),
            templateRepoId: z.string(),
            templateId: z.string(),
            target: z.enum(["download", "create"]).default("download"),
            repositoryId: z.string().optional(),
            parentId: z.string().optional(),
            bindingId: z.string().optional(),
            items: z
              .array(
                z.object({
                  fileName: z
                    .string()
                    .regex(/^[^/\\]+$/)
                    .optional(),
                  payload: z.record(z.string(), z.unknown()),
                }),
              )
              .min(1)
              .max(200),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: "Batch queued; one render per item. Repeating a request with its batchId returns the same batch.",
      content: {
        "application/json": {
          schema: z.object({
            batchId: z.uuid(),
            templateRepoId: z.string(),
            templateId: z.string(),
            target: z.enum(["download", "create"]),
            total: z.number().int(),
            items: z.array(z.object({ id: z.uuid(), fileName: z.string(), status: z.enum(renderStatus.enumValues) })),
          }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "Writer role required; API keys can queue download batches only" },
    404: {
      description: "Unknown template, DMS target without configured DMS, or batchId of another request",
      content: { "application/json": { schema: errorSchema } },
    },
    413: { description: "Request body larger than 5 MiB" },
    422: {
      description: "An item payload does not match the template schema or exceeds 100 KiB",
      content: {
        "application/json": {
          schema: errorSchema.extend({
            details: z.array(
              z.object({ index: z.number().int(), property: z.string().optional(), message: z.string().optional() }),
            ),
          }),
        },
      },
    },
    503: {
      description: "Template repository not loaded at the moment, nothing was queued; retry later",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const listBatchesRoute = createRoute({
  method: "get",
  path: "/api/v1/batches",
  responses: {
    200: {
      description: "Batches of the signed-in user, newest first",
      content: { "application/json": { schema: z.array(summarySchema) } },
    },
    401: { description: "No session" },
  },
});

const batchRoute = createRoute({
  method: "get",
  path: "/api/v1/batches/{batchId}",
  request: { params: batchParams },
  responses: {
    200: {
      description: "Batch of the signed-in user with the status of every item",
      content: {
        "application/json": {
          schema: summarySchema.extend({
            items: z.array(
              itemStatusSchema.extend({
                fileName: z.string(),
                error: z.string().nullable(),
                dmsObjectId: z.string().nullable(),
                dmsVersionId: z.string().nullable(),
                pdfAvailable: z.boolean().openapi({ description: "PDF of a download item can still be downloaded" }),
              }),
            ),
          }),
        },
      },
    },
    401: { description: "No session" },
    404: { description: "Unknown batch", content: { "application/json": { schema: errorSchema } } },
  },
});

const retryBatchRoute = createRoute({
  method: "post",
  path: "/api/v1/batches/{batchId}/retry",
  middleware: [requireWriter] as const,
  request: {
    params: batchParams,
    body: {
      content: {
        "application/json": {
          schema: z.object({ renderId: z.uuid().optional().openapi({ description: "Only this failed item" }) }),
        },
      },
    },
  },
  responses: {
    202: {
      description: "Failed items queued again",
      content: { "application/json": { schema: z.object({ batchId: z.uuid(), retried: z.number().int() }) } },
    },
    401: { description: "No session" },
    403: { description: "Readers cannot retry batches" },
    404: { description: "Unknown batch", content: { "application/json": { schema: errorSchema } } },
  },
});

const batchPdfRoute = createRoute({
  method: "get",
  path: "/api/v1/batches/{batchId}/items/{renderId}/pdf",
  request: { params: batchParams.extend({ renderId: z.uuid() }) },
  responses: {
    200: {
      description: "PDF/A-3b of a finished download item",
      content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
    },
    401: { description: "No session" },
    404: {
      description: "Unknown item or template, PDF not ready, expired or evicted",
      content: { "application/json": { schema: errorSchema } },
    },
    503: {
      description: "PDF stored, but its template repository is not loaded at the moment; retry later",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const listAdminBatchesRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/batches",
  middleware: [requireAction("batches")] as const,
  responses: {
    200: {
      description: "Instance batches, newest first",
      content: { "application/json": { schema: z.array(summarySchema) } },
    },
    401: { description: "No session" },
    403: { description: "Admins only" },
  },
});

const adminBatchRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/batches/{batchId}",
  middleware: [requireAction("batches")] as const,
  request: { params: batchParams },
  responses: {
    200: {
      description: "Batch and item status metadata",
      content: { "application/json": { schema: summarySchema.extend({ items: z.array(itemStatusSchema) }) } },
    },
    401: { description: "No session" },
    403: { description: "Admins only" },
    404: { description: "Unknown batch", content: { "application/json": { schema: errorSchema } } },
  },
});

const retryAdminBatchRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/batches/{batchId}/retry",
  middleware: [requireAction("batches")] as const,
  request: { params: batchParams },
  responses: {
    202: {
      description: "Failed and cancelled items queued again",
      content: { "application/json": { schema: batchParams.extend({ retried: z.number().int() }) } },
    },
    401: { description: "No session" },
    403: { description: "Admins only" },
    404: { description: "Unknown batch", content: { "application/json": { schema: errorSchema } } },
  },
});

const cancelAdminBatchRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/batches/{batchId}/cancel",
  middleware: [requireAction("batches")] as const,
  request: { params: batchParams },
  responses: {
    202: {
      description: "Items waiting in the queue cancelled",
      content: { "application/json": { schema: batchParams.extend({ cancelled: z.number().int() }) } },
    },
    401: { description: "No session" },
    403: { description: "Admins only" },
    404: { description: "Unknown batch", content: { "application/json": { schema: errorSchema } } },
  },
});

const countWhere = (status: (typeof renderStatus.enumValues)[number]) =>
  sql<number>`count(*) filter (where ${renders.status} = ${status})`.mapWith(Number);

export function batchRoutes({ boss, database, dms, pdfs }: BatchDeps) {
  async function summaries(scope: SQL | undefined) {
    const rows = await database
      .select({
        batchId: renders.batchId,
        templateRepoId: renders.templateRepoId,
        templateId: renders.templateId,
        target: renders.target,
        dms: renders.dms,
        total: count(),
        pending: countWhere("pending"),
        succeeded: countWhere("succeeded"),
        failed: countWhere("failed"),
        cancelled: countWhere("cancelled"),
        createdAt: min(renders.createdAt),
        updatedAt: max(renders.updatedAt),
      })
      .from(renders)
      .where(scope)
      .groupBy(renders.batchId, renders.templateRepoId, renders.templateId, renders.target, renders.dms)
      .orderBy(desc(min(renders.createdAt)));
    return rows.flatMap(({ batchId: id, target, createdAt, updatedAt, ...row }) =>
      id && target !== "version" && createdAt && updatedAt
        ? [{ ...row, batchId: id, target, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }]
        : [],
    );
  }

  async function batchExists(scope: SQL | undefined) {
    const [row] = await database.select({ id: renders.batchId }).from(renders).where(scope).limit(1);
    return Boolean(row);
  }

  async function retryItems(scope: SQL | undefined) {
    return database.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: renders.id,
          status: renders.status,
          userId: renders.userId,
          apiKeyId: renders.apiKeyId,
          templateId: renders.templateId,
          templateRepoId: renders.templateRepoId,
        })
        .from(renders)
        .where(scope)
        .orderBy(asc(renders.id))
        .for("update");
      if (!rows[0] || !(await batchTemplate(tx, rows[0]))) return 0;
      const db = fromDrizzle(tx, sql);
      const restarted = await rows.reduce(async (previous, { id, status }) => {
        const ids = await previous;
        const { affected } =
          status === "cancelled" ? await boss.resume(queue, id, { db }) : await boss.retry(queue, id, { db });
        if (affected > 0) ids.push(id);
        return ids;
      }, Promise.resolve<string[]>([]));
      if (restarted.length > 0) {
        await tx
          .update(renders)
          .set({
            status: "pending",
            error: null,
            // WHY: Paperless may still be storing an unconfirmed upload, so only a later retry sends it again
            dmsObjectId: sql`case when ${renders.dmsObjectId} = ${renders.id}::text and ${renders.updatedAt} < now() - interval '2 minutes' then null else ${renders.dmsObjectId} end`,
          })
          .where(inArray(renders.id, restarted));
      }
      return restarted.length;
    });
  }

  return new OpenAPIHono<AppEnv>()
    .openapi(createBatchRoute, async (c) => {
      const { batchId = crypto.randomUUID(), ...request } = c.req.valid("json");
      const { templateRepoId, templateId, target, items, repositoryId, parentId, bindingId } = request;
      const apiKeyId = c.get("apiKeyId");
      if (apiKeyId && target === "create") return c.json({ error: "Forbidden" }, 403);
      const repo = templateRepos.get(templateRepoId);
      if (!repo && (await configuredSources(database)).has(templateRepoId))
        return c.json({ error: "Template repository not loaded, retry later" }, 503);
      if (!repo) return c.json({ error: "Unknown template repository" }, 404);
      const template = usableTemplate(repo, templateId, c.get("templateGroups"));
      if (!template) return c.json({ error: "Unknown template" }, 404);
      if (target === "create" && !dms) return c.json({ error: "No DMS configured" }, 404);
      const details = items.flatMap(({ payload }, index) =>
        Buffer.byteLength(JSON.stringify(payload)) > payloadMaxBytes
          ? [{ index, message: "Payload larger than 100 KiB" }]
          : validatePayload(template, payload, repo.validator).map((detail) => ({ index, ...detail })),
      );
      if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);

      const dmsOperationHash = hashOperation(request);
      const rows = items.map(({ fileName }, index) => ({
        // WHY: UUIDv7 ids sort in item order, so the batch keeps its recipient order without an extra column
        id: Bun.randomUUIDv7(),
        userId: c.get("user").id,
        apiKeyId,
        batchId,
        templateRepoId,
        templateId,
        commitSha: repo.commitSha,
        fileName: fileName ?? `${templateId}-${index + 1}.pdf`,
        target,
        dms: target === "create" ? dms?.name : undefined,
        dmsOperationHash,
        bindingId,
        dmsRepositoryId: repositoryId,
        dmsParentId: parentId,
      }));
      const batch = await database.transaction(async (tx) => {
        // INVARIANT: the lock lets simultaneous requests with one batchId create only one batch
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${batchId}, 0))`);
        const sameBatch = eq(renders.batchId, batchId);
        const [taken] = await tx.select({ id: renders.id }).from(renders).where(sameBatch).limit(1);
        if (taken) {
          return tx
            .select({ id: renders.id, fileName: renders.fileName, status: renders.status })
            .from(renders)
            .where(and(sameBatch, renderOwner(c), eq(renders.dmsOperationHash, dmsOperationHash)))
            .orderBy(asc(renders.id));
        }
        await tx.insert(renders).values(rows);
        const jobIds = await boss.insert(
          queue,
          rows.map(({ id }, index) => ({ id, data: { renderId: id, payload: items[index]!.payload } })),
          { db: fromDrizzle(tx, sql), returnId: true },
        );
        if (jobIds?.length !== rows.length) throw new Error("Could not enqueue all batch items");
        return rows.map(({ id, fileName }) => ({ id, fileName, status: "pending" as const }));
      });
      if (batch.length === 0) return c.json({ error: "Unknown batch" }, 404);
      return c.json({ batchId, templateRepoId, templateId, target, total: batch.length, items: batch }, 202);
    })
    .openapi(listBatchesRoute, async (c) =>
      c.json(await summaries(and(renderOwner(c), isNotNull(renders.batchId))), 200),
    )
    .openapi(batchRoute, async (c) => {
      const { batchId } = c.req.valid("param");
      const ownerBatch = and(eq(renders.batchId, batchId), renderOwner(c));
      const [summary] = await summaries(ownerBatch);
      if (!summary) return c.json({ error: "Unknown batch" }, 404);
      const items = await database
        .select({
          id: renders.id,
          fileName: renders.fileName,
          status: renders.status,
          error: renders.error,
          dmsObjectId: renders.dmsObjectId,
          dmsVersionId: renders.dmsVersionId,
          createdAt: renders.createdAt,
          updatedAt: renders.updatedAt,
        })
        .from(renders)
        .where(ownerBatch)
        .orderBy(asc(renders.id));
      return c.json(
        {
          ...summary,
          items: await Promise.all(
            items.map(async (item) => ({
              ...item,
              dmsObjectId: item.status === "succeeded" ? item.dmsObjectId : null,
              pdfAvailable: summary.target === "download" && item.status === "succeeded" && (await pdfs.has(item.id)),
              createdAt: item.createdAt.toISOString(),
              updatedAt: item.updatedAt.toISOString(),
            })),
          ),
        },
        200,
      );
    })
    .openapi(retryBatchRoute, async (c) => {
      const { batchId } = c.req.valid("param");
      const { renderId } = c.req.valid("json");
      const ownerBatch = and(eq(renders.batchId, batchId), renderOwner(c));
      if (!(await batchExists(ownerBatch))) return c.json({ error: "Unknown batch" }, 404);
      const retried = await retryItems(
        and(ownerBatch, eq(renders.status, "failed"), renderId ? eq(renders.id, renderId) : undefined),
      );
      return c.json({ batchId, retried }, 202);
    })
    .openapi(batchPdfRoute, async (c) => {
      const { batchId, renderId } = c.req.valid("param");
      const [row] = await database
        .select({
          id: renders.id,
          fileName: renders.fileName,
          templateRepoId: renders.templateRepoId,
          templateId: renders.templateId,
        })
        .from(renders)
        .where(
          and(
            eq(renders.id, renderId),
            eq(renders.batchId, batchId),
            renderOwner(c),
            eq(renders.target, "download"),
            eq(renders.status, "succeeded"),
          ),
        );
      const repo = row && templateRepos.get(row.templateRepoId);
      const pdf = row && usableTemplate(repo, row.templateId, c.get("templateGroups")) && (await pdfs.read(row.id));
      if (row && !repo && (await pdfs.has(row.id)) && (await configuredSources(database)).has(row.templateRepoId))
        return c.json({ error: "Template repository not loaded, retry later" }, 503);
      if (!row || !pdf) return c.json({ error: "Unknown item or PDF not available" }, 404);
      return c.body(pdf, 200, pdfHeaders(row.fileName));
    })
    .openapi(listAdminBatchesRoute, async (c) => c.json(await summaries(isNotNull(renders.batchId)), 200))
    .openapi(adminBatchRoute, async (c) => {
      const batch = eq(renders.batchId, c.req.valid("param").batchId);
      const [summary] = await summaries(batch);
      if (!summary) return c.json({ error: "Unknown batch" }, 404);
      const items = await database
        .select({ id: renders.id, status: renders.status, createdAt: renders.createdAt, updatedAt: renders.updatedAt })
        .from(renders)
        .where(batch)
        .orderBy(asc(renders.id));
      return c.json(
        {
          ...summary,
          items: items.map(({ createdAt, updatedAt, ...item }) => ({
            ...item,
            createdAt: createdAt.toISOString(),
            updatedAt: updatedAt.toISOString(),
          })),
        },
        200,
      );
    })
    .openapi(retryAdminBatchRoute, async (c) => {
      const { batchId } = c.req.valid("param");
      const batch = eq(renders.batchId, batchId);
      if (!(await batchExists(batch))) return c.json({ error: "Unknown batch" }, 404);
      const retried = await retryItems(and(batch, inArray(renders.status, ["failed", "cancelled"])));
      return c.json({ batchId, retried }, 202);
    })
    .openapi(cancelAdminBatchRoute, async (c) => {
      const { batchId } = c.req.valid("param");
      const batch = eq(renders.batchId, batchId);
      if (!(await batchExists(batch))) return c.json({ error: "Unknown batch" }, 404);
      const cancelled = await database.transaction(async (tx) => {
        const rows = await tx
          .select({ id: renders.id })
          .from(renders)
          .where(and(batch, eq(renders.status, "pending")))
          .orderBy(asc(renders.id))
          .for("update");
        const db = fromDrizzle(tx, sql);
        const ids = await rows.reduce(async (previous, { id }) => {
          const locked = await previous;
          // INVARIANT: this pg-boss update locks only jobs a worker has not claimed
          const { updated } = await boss.update(queue, undefined, { id, db });
          if (updated > 0) locked.push(id);
          return locked;
        }, Promise.resolve<string[]>([]));
        if (ids.length === 0) return 0;
        const { affected } = await boss.cancel(queue, ids, { db });
        if (affected !== ids.length) throw new Error("Could not cancel all locked batch items");
        await tx.update(renders).set({ status: "cancelled" }).where(inArray(renders.id, ids));
        return affected;
      });
      return c.json({ batchId, cancelled }, 202);
    });
}
