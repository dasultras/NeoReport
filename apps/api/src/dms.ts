import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import { render as renders } from "@neoreport/shared/db/schema";
import {
  type DmsAdapter,
  type DmsStoreResult,
  DmsConflictError,
  DmsNotFoundError,
  DmsPartialWriteError,
  DmsPermissionError,
  DmsSessionExpiredError,
  DmsTaskFailedError,
  DmsUploadUnknownError,
  DmsValidationError,
  extractDmsProperties,
  prefillFromDms,
} from "@neoreport/shared/dms";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { isRecord } from "@neoreport/shared/migrate";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { hashOperation, versionPayload } from "./dms-documents";
import { errorMessage, errorSchema, invalidPayloadSchema } from "./errors";
import { type AppEnv, requireWriter } from "./rbac";
import { usableTemplate } from "./template-access";
import { payloadMaxBytes, render, templateRepos, validatePayload } from "./templates";

const dmsFailureSchema = errorSchema.extend({ renderId: z.uuid(), partial: z.boolean().optional() });
const dmsContextSchema = z.object({
  objectId: z.string(),
  versionId: z.string().optional(),
  name: z.string().optional(),
  canWrite: z.boolean().optional(),
  isFolder: z.boolean().optional(),
});
const dmsStoredSchema = z.object({
  fileName: z.string().optional(),
  renderId: z.uuid(),
  objectId: z.string(),
  versionId: z.string().optional(),
  href: z.string().optional(),
});
const objectParams = z.object({ objectId: z.string() });

const dmsStatusRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/status",
  responses: {
    200: {
      description: "Configured DMS adapter",
      content: {
        "application/json": { schema: z.object({ enabled: z.boolean(), adapter: z.string().optional() }) },
      },
    },
    401: { description: "No session" },
  },
});

const alfrescoRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/alfresco/{objectId}",
  request: { params: z.object({ objectId: z.guid() }) },
  responses: {
    200: {
      description: "Alfresco launch context",
      content: {
        "application/json": {
          schema: z.object({
            name: z.string(),
            isFolder: z.boolean(),
            templateRepoId: z.string().optional(),
            templateId: z.string().optional(),
          }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "No access" },
    404: { description: "Unknown Alfresco object" },
    502: { description: "Alfresco request failed" },
  },
});

const dmsPrefillRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/objects/{objectId}/prefill",
  request: {
    params: objectParams,
    query: z.object({ templateRepoId: z.string(), templateId: z.string(), repositoryId: z.string().optional() }),
  },
  responses: {
    200: {
      description: "Form payload and object details needed to display and update the document",
      content: {
        "application/json": {
          schema: z.object({ context: dmsContextSchema, payload: z.record(z.string(), z.unknown()) }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "No access" },
    404: {
      description: "No DMS configured, unknown template or unknown DMS object",
      content: { "application/json": { schema: errorSchema } },
    },
    502: { description: "DMS request failed", content: { "application/json": { schema: errorSchema } } },
  },
});

const dmsEnvelopeRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/objects/{objectId}/envelope",
  request: {
    params: objectParams,
    query: z.object({ repositoryId: z.string().optional(), versionId: z.string().optional() }),
  },
  responses: {
    200: {
      description: "Envelope embedded in the PDF/A-3b stored in the DMS",
      content: {
        "application/json": {
          schema: z.object({
            templateRepoId: z.string(),
            templateId: z.string(),
            payload: z.record(z.string(), z.unknown()),
            schema: z.record(z.string(), z.unknown()),
            manifest: z.record(z.string(), z.unknown()),
            versionId: z.string().optional(),
          }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "No access" },
    404: {
      description: "No DMS configured or unknown DMS object",
      content: { "application/json": { schema: errorSchema } },
    },
    422: { description: "PDF without NeoReport envelope", content: { "application/json": { schema: errorSchema } } },
    502: { description: "DMS request failed", content: { "application/json": { schema: errorSchema } } },
  },
});

const dmsStoreRoute = createRoute({
  method: "post",
  path: "/api/v1/dms/store",
  middleware: [bodyLimit({ maxSize: payloadMaxBytes }), requireWriter] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            templateRepoId: z.string(),
            templateId: z.string(),
            payload: z.record(z.string(), z.unknown()),
            fileName: z
              .string()
              .regex(/^[^/\\]+$/)
              .optional(),
            target: z.enum(["create", "version"]).default("create"),
            repositoryId: z.string().optional(),
            parentId: z.string().optional(),
            objectId: z.string().optional(),
            expectedVersion: z.string().optional(),
            bindingId: z.string().optional(),
            renderId: z.uuid().optional().openapi({
              description: "Generate an ID before the first request and reuse it for retries of the same operation.",
            }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Retried render was already stored in the DMS",
      content: { "application/json": { schema: dmsStoredSchema } },
    },
    201: { description: "PDF/A-3b stored in the DMS", content: { "application/json": { schema: dmsStoredSchema } } },
    401: { description: "No session" },
    403: { description: "Readers cannot store" },
    404: {
      description: "No DMS configured, unknown template or unknown render",
      content: { "application/json": { schema: errorSchema } },
    },
    409: {
      description: "DMS version changed or DMS upload still in progress. Retry with the same renderId.",
      content: {
        "application/json": { schema: dmsFailureSchema.extend({ reason: z.literal("in-progress").optional() }) },
      },
    },
    413: { description: "Request body larger than 100 KiB" },
    422: {
      description: "Payload does not match the template schema",
      content: { "application/json": { schema: invalidPayloadSchema } },
    },
    502: {
      description: "Rendering or DMS request failed; retry with renderId",
      content: { "application/json": { schema: dmsFailureSchema } },
    },
  },
});

function dmsError(
  c: Context<AppEnv>,
  error: unknown,
  operation: "launch" | "envelope" | "prefill" | { phase: "store" | "lookup" | "replay"; renderId: string },
) {
  // WHY: the NeoReport session is still valid, so the sign-in page would lead straight back here in a loop
  if (error instanceof DmsSessionExpiredError) return c.body(null, 401, { "X-NeoReport-Login": "dms" });
  if (error instanceof DmsPermissionError) return c.body(null, 403);
  const missing = error instanceof DmsNotFoundError;
  if (operation === "launch") return c.body(null, missing ? 404 : 502);
  const message = errorMessage(error);
  if (operation === "prefill") return c.json({ error: message }, missing ? 404 : 502);
  if (typeof operation === "object" && operation.phase !== "store")
    return c.json(
      { error: message, renderId: operation.renderId },
      missing && operation.phase === "replay" ? 404 : 502,
    );
  if (missing) return c.json({ error: "Unknown DMS object" }, 404);
  if (operation === "envelope") return c.json({ error: message }, 502);
  const { renderId } = operation;
  if (error instanceof DmsPartialWriteError) return c.json({ error: message, renderId, partial: true }, 502);
  if (error instanceof DmsValidationError)
    return c.json({ error: "Invalid DMS properties", details: error.fields }, 422);
  return c.json({ error: message, renderId }, error instanceof DmsConflictError ? 409 : 502);
}

type DmsDeps = {
  database: AppDatabase;
  adapter?: DmsAdapter;
  configured?: string;
};

export function dmsRoutes({ database, adapter, configured }: DmsDeps) {
  return new OpenAPIHono<AppEnv>()
    .openapi(dmsStatusRoute, (c) =>
      c.json(configured ? { enabled: true, adapter: configured } : { enabled: false }, 200),
    )
    .openapi(alfrescoRoute, async (c) => {
      if (!adapter) return c.body(null, 404);
      try {
        const { name, isFolder, template } = await adapter.getContext(c.req.raw.headers, c.req.valid("param").objectId);
        if (name === undefined || isFolder === undefined) return c.body(null, 404);
        if (
          !isFolder &&
          (!template ||
            !usableTemplate(templateRepos.get(template.templateRepoId), template.templateId, c.get("templateGroups")))
        )
          return c.body(null, 404);
        return c.json({ name, isFolder, ...template }, 200);
      } catch (error) {
        return dmsError(c, error, "launch");
      }
    })
    .openapi(dmsPrefillRoute, async (c) => {
      if (!adapter) return c.json({ error: "No DMS configured" }, 404);
      const { templateRepoId, templateId, repositoryId } = c.req.valid("query");
      const repo = templateRepos.get(templateRepoId);
      if (!repo) return c.json({ error: "Unknown template repository" }, 404);
      const template = usableTemplate(repo, templateId, c.get("templateGroups"));
      if (!template) return c.json({ error: "Unknown template" }, 404);
      try {
        const headers = c.req.raw.headers;
        const { objectId } = c.req.valid("param");
        const node = await adapter.getContext(headers, objectId, repositoryId);
        const { properties, versionId, isFolder, name, canWrite } = node;
        const context = { objectId: node.objectId, versionId, isFolder, name, canWrite };
        if (isFolder !== false && !node.template)
          return c.json({ context, payload: prefillFromDms(template.schema, properties) }, 200);
        if (!versionId || node.template?.templateRepoId !== templateRepoId || node.template.templateId !== templateId)
          return c.json({ error: "Not a matching NeoReport document" }, 404);
        const pdf = await adapter.getDocumentPdf(headers, objectId, { repositoryId, versionId });
        const envelope = await extractEnvelope(pdf);
        if (
          !isRecord(envelope?.manifest) ||
          envelope.manifest.templateRepoId !== templateRepoId ||
          envelope.manifest.templateId !== templateId ||
          !isRecord(envelope.payload)
        )
          return c.json({ error: "Invalid NeoReport document" }, 404);
        const payload = versionPayload(repo, template, envelope.payload);
        return c.json(
          { context, payload: prefillFromDms(template.schema, properties, { payload, internalOnly: true }) },
          200,
        );
      } catch (error) {
        return dmsError(c, error, "prefill");
      }
    })
    .openapi(dmsEnvelopeRoute, async (c) => {
      if (!adapter) return c.json({ error: "No DMS configured" }, 404);
      const { repositoryId, versionId } = c.req.valid("query");
      let pdf: ArrayBuffer;
      try {
        pdf = await adapter.getDocumentPdf(c.req.raw.headers, c.req.valid("param").objectId, {
          repositoryId,
          versionId,
        });
      } catch (error) {
        return dmsError(c, error, "envelope");
      }
      const envelope = await extractEnvelope(pdf).catch(() => undefined);
      const manifest = envelope?.manifest;
      if (
        !isRecord(envelope?.payload) ||
        !isRecord(envelope.schema) ||
        !isRecord(manifest) ||
        typeof manifest.templateRepoId !== "string" ||
        typeof manifest.templateId !== "string"
      ) {
        return c.json({ error: "The PDF has no NeoReport envelope" }, 422);
      }
      if (!usableTemplate(templateRepos.get(manifest.templateRepoId), manifest.templateId, c.get("templateGroups"))) {
        return c.json({ error: "Unknown DMS object" }, 404);
      }
      const { payload, schema } = envelope;
      return c.json(
        {
          templateRepoId: manifest.templateRepoId,
          templateId: manifest.templateId,
          payload,
          schema,
          manifest,
          versionId,
        },
        200,
      );
    })
    .openapi(dmsStoreRoute, async (c) => {
      if (!adapter) return c.json({ error: "No DMS configured" }, 404);
      const {
        templateRepoId,
        templateId,
        payload,
        renderId,
        fileName = `${templateId}.pdf`,
        ...request
      } = c.req.valid("json");
      c.set("auditDmsVersion", request.target === "version");
      const { target, repositoryId, parentId, objectId, bindingId } = request;
      const repo = templateRepos.get(templateRepoId);
      if (!repo) return c.json({ error: "Unknown template repository" }, 404);
      const template = usableTemplate(repo, templateId, c.get("templateGroups"));
      if (!template) return c.json({ error: "Unknown template" }, 404);
      const details = validatePayload(template, payload, repo.validator);
      if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);
      const userId = c.get("user").id;
      const headers = c.req.raw.headers;

      const { taskResult } = adapter;
      const receipt = {
        id: renders.id,
        status: renders.status,
        objectId: renders.dmsObjectId,
        versionId: renders.dmsVersionId,
      };
      const operationHash = hashOperation({ templateRepoId, templateId, payload, fileName, ...request });
      const [created] = await database
        .insert(renders)
        .values({
          id: renderId,
          userId,
          templateRepoId,
          templateId,
          commitSha: repo.commitSha,
          fileName,
          target,
          dms: adapter.name,
          dmsOperationHash: operationHash,
          bindingId,
          dmsRepositoryId: repositoryId,
          dmsParentId: parentId,
          dmsObjectId: taskResult ? undefined : objectId,
        })
        .onConflictDoNothing({ target: renders.id })
        .returning(receipt);
      const [row] =
        !created && renderId
          ? await database
              .select(receipt)
              .from(renders)
              .where(
                and(
                  eq(renders.id, renderId),
                  eq(renders.userId, userId),
                  eq(renders.templateRepoId, templateRepoId),
                  eq(renders.templateId, templateId),
                  eq(renders.dms, adapter.name),
                  eq(renders.dmsOperationHash, operationHash),
                  isNull(renders.batchId),
                ),
              )
          : [created];
      if (!row) return c.json({ error: "Unknown render" }, 404);
      // INVARIANT: with taskResult, a pending render holds the task ID in dmsObjectId until the document exists.
      let taskId = taskResult && row.status === "pending" ? row.objectId : null;
      const finish = (values: Partial<typeof renders.$inferInsert>) => {
        const ownTask = taskId ? eq(renders.dmsObjectId, taskId) : isNull(renders.dmsObjectId);
        return database
          .update(renders)
          .set(values)
          .where(
            and(
              eq(renders.id, row.id),
              ne(renders.status, "succeeded"),
              taskResult && values.status === "failed" ? ownTask : undefined,
            ),
          );
      };

      const complete = async (stored: DmsStoreResult, status: 200 | 201) => {
        await finish({
          status: "succeeded",
          error: null,
          dmsObjectId: stored.objectId,
          dmsVersionId: stored.versionId,
        });
        return c.json({ renderId: row.id, ...stored }, status);
      };
      const pending = () =>
        c.json(
          {
            error: "DMS upload in progress",
            reason: "in-progress" as const,
            renderId: row.id,
          },
          409,
        );
      if (!created && renderId) {
        try {
          if (row.status === "succeeded" && row.objectId) {
            const stored = await adapter.getReceipt(headers, row.objectId);
            return c.json({ renderId, ...stored, versionId: row.versionId ?? undefined }, 200);
          }
          const stored =
            (await adapter.findByUniqueTag(headers, row.id, repositoryId)) ??
            (taskId ? await taskResult?.(taskId) : undefined);
          if (stored) return await complete(stored, 200);
          if (taskId) return pending();
        } catch (error) {
          if (error instanceof DmsTaskFailedError) {
            await finish({ status: "failed", error: errorMessage(error), dmsObjectId: null });
          }
          return dmsError(c, error, { phase: row.status === "succeeded" ? "replay" : "lookup", renderId: row.id });
        }
        if (taskResult) {
          // WHY: allow a crash before task acceptance to expire beyond the render and upload window.
          const [claimed] = await database
            .update(renders)
            .set({ status: "pending", error: null })
            .where(
              and(
                eq(renders.id, row.id),
                isNull(renders.dmsObjectId),
                or(
                  eq(renders.status, "failed"),
                  and(eq(renders.status, "pending"), sql`${renders.updatedAt} < now() - interval '2 minutes'`),
                ),
              ),
            )
            .returning({ id: renders.id });
          if (!claimed) return pending();
        }
      }

      try {
        const pdf = await render(repo, template, payload);
        const properties = extractDmsProperties(template.schema, payload);
        const upload = {
          ...request,
          templateRepoId,
          templateId,
          schema: template.schema,
          renderId: row.id,
          fileName,
          pdf,
          properties,
        };
        const stored = await adapter.store(headers, upload, async (id) => {
          taskId = id;
          await finish({ dmsObjectId: id });
        });
        return await complete(stored, 201);
      } catch (error) {
        if (error instanceof DmsUploadUnknownError || (taskId && !(error instanceof DmsTaskFailedError)))
          return pending();
        const partial = error instanceof DmsPartialWriteError ? error.stored : undefined;
        await finish({
          status: "failed",
          error: errorMessage(error),
          dmsObjectId: partial?.objectId ?? (taskResult ? null : undefined),
          dmsVersionId: partial?.versionId,
        });
        return dmsError(c, error, { phase: "store", renderId: row.id });
      }
    });
}
