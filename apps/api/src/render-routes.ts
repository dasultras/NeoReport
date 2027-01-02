import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { render as renders, renderStatus, renderTarget } from "@neoreport/shared/db/schema";
import { and, eq } from "drizzle-orm";
import { bodyLimit } from "hono/body-limit";
import { database } from "./db";
import { errorMessage, errorSchema, invalidPayloadSchema } from "./errors";
import { PdfTooLargeError, pdfHeaders } from "./pdf-store";
import { type AppEnv, renderOwner } from "./rbac";
import { pdfs } from "./services";
import { usableTemplate } from "./template-access";
import { payloadMaxBytes, render, templateRepos, validatePayload } from "./templates";

const payloadLimit = bodyLimit({ maxSize: payloadMaxBytes });

export const renderRoute = createRoute({
  method: "post",
  path: "/api/v1/render",
  middleware: [payloadLimit] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            templateRepoId: z.string(),
            templateId: z.string(),
            payload: z.record(z.string(), z.unknown()),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description:
        "PDF/A-3b with payload.json, schema.json and manifest.json attached, also stored for /api/v1/renders/{renderId}/pdf",
      headers: z.object({ "X-Render-Id": z.uuid().openapi({ description: "See /api/v1/renders/{renderId}" }) }),
      content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
    },
    401: { description: "No session" },
    404: { description: "Unknown template", content: { "application/json": { schema: errorSchema } } },
    413: { description: "Request body larger than 100 KiB" },
    422: {
      description: "Payload does not match the template schema",
      content: { "application/json": { schema: invalidPayloadSchema } },
    },
    507: {
      description: "PDF larger than the whole PDF storage (PDF_MAX_MIB)",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const renderStatusRoute = createRoute({
  method: "get",
  path: "/api/v1/renders/{renderId}",
  request: { params: z.object({ renderId: z.uuid() }) },
  responses: {
    200: {
      description: "Status of a render of the signed-in user",
      content: {
        "application/json": {
          schema: z.object({
            id: z.uuid(),
            templateRepoId: z.string(),
            templateId: z.string(),
            commitSha: z.string(),
            fileName: z.string(),
            target: z.enum(renderTarget.enumValues),
            status: z.enum(renderStatus.enumValues),
            error: z.string().nullable(),
            dms: z.string().nullable(),
            dmsObjectId: z.string().nullable(),
            dmsVersionId: z.string().nullable(),
            createdAt: z.iso.datetime(),
            updatedAt: z.iso.datetime(),
          }),
        },
      },
    },
    401: { description: "No session" },
    404: { description: "Unknown render", content: { "application/json": { schema: errorSchema } } },
  },
});

const renderPdfRoute = createRoute({
  method: "get",
  path: "/api/v1/renders/{renderId}/pdf",
  request: { params: z.object({ renderId: z.uuid() }) },
  responses: {
    200: {
      description: "Stored PDF/A-3b of a finished download render of the signed-in user",
      content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
    },
    401: { description: "No session" },
    404: {
      description: "Unknown render, or PDF expired or evicted",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

export const renderRoutes = new OpenAPIHono<AppEnv>()
  .openapi(renderRoute, async (c) => {
    const { templateRepoId, templateId, payload } = c.req.valid("json");
    const repo = templateRepos.get(templateRepoId);
    if (!repo) return c.json({ error: "Unknown template repository" }, 404);
    const template = usableTemplate(repo, templateId, c.get("templateGroups"));
    if (!template) return c.json({ error: "Unknown template" }, 404);
    const details = validatePayload(template, payload, repo.validator);
    if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);
    const fileName = `${templateId}.pdf`;
    const [row] = await database
      .insert(renders)
      .values({
        userId: c.get("user").id,
        apiKeyId: c.get("apiKeyId"),
        templateRepoId,
        templateId,
        commitSha: repo.commitSha,
        fileName,
        target: "download",
      })
      .returning({ id: renders.id });
    if (!row) throw new Error("Render row was not created");
    const finish = (values: Partial<typeof renders.$inferInsert>) =>
      database.update(renders).set(values).where(eq(renders.id, row.id));
    try {
      const pdf = await render(repo, template, payload);
      await pdfs.write(row.id, pdf);
      await finish({ status: "succeeded" });
      return c.body(pdf, 200, {
        ...pdfHeaders(fileName),
        "X-Render-Id": row.id,
      });
    } catch (error) {
      await finish({ status: "failed", error: errorMessage(error) });
      if (error instanceof PdfTooLargeError) return c.json({ error: error.message }, 507);
      throw error;
    }
  })
  .openapi(renderStatusRoute, async (c) => {
    const [row] = await database
      .select({
        id: renders.id,
        templateRepoId: renders.templateRepoId,
        templateId: renders.templateId,
        commitSha: renders.commitSha,
        fileName: renders.fileName,
        target: renders.target,
        status: renders.status,
        error: renders.error,
        dms: renders.dms,
        dmsObjectId: renders.dmsObjectId,
        dmsVersionId: renders.dmsVersionId,
        createdAt: renders.createdAt,
        updatedAt: renders.updatedAt,
      })
      .from(renders)
      .where(and(eq(renders.id, c.req.valid("param").renderId), renderOwner(c)));
    if (!row) return c.json({ error: "Unknown render" }, 404);
    if (row.dms === "paperless" && row.status !== "succeeded") row.dmsObjectId = null;
    return c.json({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }, 200);
  })
  .openapi(renderPdfRoute, async (c) => {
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
          eq(renders.id, c.req.valid("param").renderId),
          renderOwner(c),
          eq(renders.target, "download"),
          eq(renders.status, "succeeded"),
        ),
      );
    const pdf =
      row &&
      usableTemplate(templateRepos.get(row.templateRepoId), row.templateId, c.get("templateGroups")) &&
      (await pdfs.read(row.id));
    if (!row || !pdf) return c.json({ error: "Unknown render or PDF not available" }, 404);
    return c.body(pdf, 200, pdfHeaders(row.fileName));
  });
