import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import { render as renders, renderStatus } from "@neoreport/shared/db/schema";
import { type DmsAdapter, extractDmsProperties } from "@neoreport/shared/dms";
import { and, asc, count, desc, eq, inArray, isNotNull, max, min, sql } from "drizzle-orm";
import { bodyLimit } from "hono/body-limit";
import { fromDrizzle, type Job, type PgBoss } from "pg-boss";
import { type PdfStore, PdfTooLargeError, pdfHeaders } from "./pdf-store";
import { type AppEnv, requireWriter } from "./rbac";
import { payloadMaxBytes, render, templateRepo, validatePayload } from "./templates";

const queue = "batch-render";
const deadLetterQueue = "batch-render-failed";
const retryLimit = 3;

type BatchJob = { renderId: string; payload: Record<string, unknown> };
type BatchDeps = { boss: PgBoss; database: AppDatabase; dms?: DmsAdapter; pdfs: PdfStore };

export async function runBatchItem(
  { database, dms, pdfs }: Omit<BatchDeps, "boss">,
  { renderId, payload }: BatchJob,
): Promise<void> {
  const [row] = await database.select().from(renders).where(eq(renders.id, renderId));
  if (!row?.batchId || row.status !== "pending") return;
  const finish = (values: Partial<typeof renders.$inferInsert>) =>
    database
      .update(renders)
      .set(values)
      .where(and(eq(renders.id, renderId), eq(renders.status, "pending")));
  try {
    const repo = templateRepo();
    const template = repo.templates.get(row.templateId);
    if (!template) throw new Error(`Unknown template ${row.templateId}`);
    if (row.target === "download") {
      await pdfs.write(row.id, await render(repo, template, payload));
      await finish({ status: "succeeded", error: null, commitSha: repo.commitSha });
      return;
    }
    if (!dms) throw new Error("No DMS configured");
    const headers = new Headers();
    const repositoryId = row.dmsRepositoryId ?? undefined;
    // INVARIANT: an earlier attempt may have stored the PDF before failing, so the uniqueTag decides first
    const stored = await dms.findByUniqueTag(headers, row.id, repositoryId);
    if (stored) {
      await finish({ status: "succeeded", error: null, dmsObjectId: stored.objectId, dmsVersionId: stored.versionId });
      return;
    }
    const created = await dms.store(headers, {
      renderId: row.id,
      target: "create",
      fileName: row.fileName,
      pdf: await render(repo, template, payload),
      properties: extractDmsProperties(template.schema, payload),
      repositoryId,
      parentId: row.dmsParentId ?? undefined,
    });
    await finish({
      status: "succeeded",
      error: null,
      commitSha: repo.commitSha,
      dmsObjectId: created.objectId,
      dmsVersionId: created.versionId,
    });
  } catch (error) {
    await finish({ error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

export async function startBatchWorker(deps: BatchDeps): Promise<void> {
  await deps.boss.createQueue(deadLetterQueue);
  await deps.boss.createQueue(queue, { retryLimit, retryDelay: 2, retryBackoff: true, deadLetter: deadLetterQueue });
  await deps.boss.work(queue, { perJobResults: true }, async ([job]: Job<BatchJob>[]) => {
    if (!job) return [];
    try {
      await runBatchItem(deps, job.data);
      return [{ id: job.id, status: "completed" }];
    } catch (error) {
      return [{ id: job.id, status: error instanceof PdfTooLargeError ? "deadletter" : "failed", output: error }];
    }
  });
  await deps.boss.work(deadLetterQueue, { transactional: true }, async ([job]: Job<BatchJob>[], tx) => {
    if (!job) return;
    await tx.executeSql(
      "UPDATE render SET status = 'failed', error = COALESCE(error, $2), updated_at = now() WHERE id = $1 AND status = 'pending'",
      [job.data.renderId, "Render job stopped before finishing"],
    );
  });
}

const errorSchema = z.object({ error: z.string() });
const batchParams = z.object({ batchId: z.uuid() });
const summarySchema = z.object({
  batchId: z.uuid(),
  templateId: z.string(),
  target: z.enum(["download", "create"]),
  dms: z.string().nullable(),
  total: z.number().int(),
  pending: z.number().int(),
  succeeded: z.number().int(),
  failed: z.number().int(),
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
      description: "Batch queued; one render per item",
      content: {
        "application/json": {
          schema: z.object({
            batchId: z.uuid(),
            templateId: z.string(),
            target: z.enum(["download", "create"]),
            total: z.number().int(),
            items: z.array(z.object({ id: z.uuid(), fileName: z.string(), status: z.enum(renderStatus.enumValues) })),
          }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "Readers cannot start batches" },
    404: {
      description: "Unknown template, or DMS target without configured DMS",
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
              z.object({
                id: z.uuid(),
                fileName: z.string(),
                status: z.enum(renderStatus.enumValues),
                error: z.string().nullable(),
                dmsObjectId: z.string().nullable(),
                dmsVersionId: z.string().nullable(),
                pdfAvailable: z.boolean().openapi({ description: "PDF of a download item can still be downloaded" }),
                createdAt: z.iso.datetime(),
                updatedAt: z.iso.datetime(),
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
      description: "Unknown item, PDF not ready, expired or evicted",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const countWhere = (status: (typeof renderStatus.enumValues)[number]) =>
  sql<number>`count(*) filter (where ${renders.status} = ${status})`.mapWith(Number);

export function batchRoutes({ boss, database, dms, pdfs }: BatchDeps) {
  async function summaries(userId: string, batchId?: string) {
    const rows = await database
      .select({
        batchId: renders.batchId,
        templateId: renders.templateId,
        target: renders.target,
        dms: renders.dms,
        total: count(),
        pending: countWhere("pending"),
        succeeded: countWhere("succeeded"),
        failed: countWhere("failed"),
        createdAt: min(renders.createdAt),
        updatedAt: max(renders.updatedAt),
      })
      .from(renders)
      .where(and(eq(renders.userId, userId), batchId ? eq(renders.batchId, batchId) : isNotNull(renders.batchId)))
      .groupBy(renders.batchId, renders.templateId, renders.target, renders.dms)
      .orderBy(desc(min(renders.createdAt)));
    return rows.flatMap(({ batchId: id, target, createdAt, updatedAt, ...row }) =>
      id && target !== "version" && createdAt && updatedAt
        ? [{ ...row, batchId: id, target, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }]
        : [],
    );
  }

  return new OpenAPIHono<AppEnv>()
    .openapi(createBatchRoute, async (c) => {
      const { templateId, target, items, repositoryId, parentId, bindingId } = c.req.valid("json");
      const repo = templateRepo();
      const template = repo.templates.get(templateId);
      if (!template) return c.json({ error: "Unknown template" }, 404);
      if (target === "create" && !dms) return c.json({ error: "No DMS configured" }, 404);
      const details = items.flatMap(({ payload }, index) =>
        Buffer.byteLength(JSON.stringify(payload)) > payloadMaxBytes
          ? [{ index, message: "Payload larger than 100 KiB" }]
          : validatePayload(template, payload, repo.validator).map((detail) => ({ index, ...detail })),
      );
      if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);

      const batchId = crypto.randomUUID();
      const rows = items.map(({ fileName }, index) => ({
        // WHY: UUIDv7 ids sort in item order, so the batch keeps its recipient order without an extra column
        id: Bun.randomUUIDv7(),
        userId: c.get("user").id,
        batchId,
        templateId,
        commitSha: repo.commitSha,
        fileName: fileName ?? `${templateId}-${index + 1}.pdf`,
        target,
        dms: target === "create" ? dms?.name : undefined,
        bindingId,
        dmsRepositoryId: repositoryId,
        dmsParentId: parentId,
      }));
      await database.transaction(async (tx) => {
        await tx.insert(renders).values(rows);
        const jobIds = await boss.insert(
          queue,
          rows.map(({ id }, index) => ({ id, data: { renderId: id, payload: items[index]!.payload } })),
          { db: fromDrizzle(tx, sql), returnId: true },
        );
        if (jobIds?.length !== rows.length) throw new Error("Could not enqueue all batch items");
      });
      return c.json(
        {
          batchId,
          templateId,
          target,
          total: rows.length,
          items: rows.map(({ id, fileName }) => ({ id, fileName, status: "pending" as const })),
        },
        202,
      );
    })
    .openapi(listBatchesRoute, async (c) => c.json(await summaries(c.get("user").id), 200))
    .openapi(batchRoute, async (c) => {
      const { batchId } = c.req.valid("param");
      const userId = c.get("user").id;
      const [summary] = await summaries(userId, batchId);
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
        .where(and(eq(renders.batchId, batchId), eq(renders.userId, userId)))
        .orderBy(asc(renders.id));
      return c.json(
        {
          ...summary,
          items: await Promise.all(
            items.map(async (item) => ({
              ...item,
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
      const userId = c.get("user").id;
      const [batch] = await database
        .select({ id: renders.batchId })
        .from(renders)
        .where(and(eq(renders.batchId, batchId), eq(renders.userId, userId)))
        .limit(1);
      if (!batch) return c.json({ error: "Unknown batch" }, 404);
      const retried = await database.transaction(async (tx) => {
        const rows = await tx
          .select({ id: renders.id })
          .from(renders)
          .where(
            and(
              eq(renders.batchId, batchId),
              eq(renders.userId, userId),
              eq(renders.status, "failed"),
              renderId ? eq(renders.id, renderId) : undefined,
            ),
          )
          .orderBy(asc(renders.id))
          .for("update");
        const db = fromDrizzle(tx, sql);
        const restarted = await rows.reduce(async (previous, { id }) => {
          const ids = await previous;
          const { affected } = await boss.retry(queue, id, { db });
          if (affected > 0) ids.push(id);
          return ids;
        }, Promise.resolve<string[]>([]));
        if (restarted.length > 0) {
          await tx.update(renders).set({ status: "pending", error: null }).where(inArray(renders.id, restarted));
        }
        return restarted.length;
      });
      return c.json({ batchId, retried }, 202);
    })
    .openapi(batchPdfRoute, async (c) => {
      const { batchId, renderId } = c.req.valid("param");
      const [row] = await database
        .select({ id: renders.id, fileName: renders.fileName })
        .from(renders)
        .where(
          and(
            eq(renders.id, renderId),
            eq(renders.batchId, batchId),
            eq(renders.userId, c.get("user").id),
            eq(renders.target, "download"),
            eq(renders.status, "succeeded"),
          ),
        );
      const pdf = row && (await pdfs.read(row.id));
      if (!row || !pdf) return c.json({ error: "Unknown item or PDF not available" }, 404);
      return c.body(pdf, 200, pdfHeaders(row.fileName));
    });
}
