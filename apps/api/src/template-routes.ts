import { join } from "node:path";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { templateRepository } from "@neoreport/shared/db/schema";
import { parseEnv, templateSourceSchema } from "@neoreport/shared/env";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { recordAudit } from "./audit-request";
import { database } from "./db";
import { errorSchema } from "./errors";
import { type AppEnv, requireAction } from "./rbac";
import { configuredSources, syncSource, templateAdminStatus, templateCatalog } from "./sources";
import { canReadResource, permitted, usableTemplate } from "./template-access";
import { templateRepos } from "./templates";
import { verifyWebhook } from "./webhook";

const env = parseEnv(process.env);
const templateCatalogSchema = z.array(
  z.object({
    templateRepoId: z.string(),
    repositoryName: z.string(),
    id: z.string(),
    title: z.string(),
    description: z.string().optional(),
  }),
);
const storedSourceSchema = templateSourceSchema.pick({ id: true, name: true, branch: true, url: true }).extend({
  edit: z.boolean().default(false),
  url: z.url({ protocol: /^https$/ }).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  }),
});
const templateAdminSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().optional(),
  locked: z.boolean(),
  branch: z.string(),
  commitSha: z.string().optional(),
  loadedAt: z.iso.datetime().optional(),
  typstVersion: z.string().optional(),
  error: z.string().optional().openapi({ description: "Why the repository is not loaded, without credentials" }),
  templates: templateCatalogSchema,
});

const adminTemplatesRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/templates",
  middleware: [requireAction("repositories")] as const,
  responses: {
    200: {
      description: "Template repositories",
      content: { "application/json": { schema: z.array(templateAdminSchema) } },
    },
    403: { description: "Administrator role required" },
  },
});
const adminTemplateSyncRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/templates/{templateRepoId}/sync",
  middleware: [requireAction("repositories")] as const,
  request: { params: z.object({ templateRepoId: z.string() }) },
  responses: {
    200: { description: "Loaded repository", content: { "application/json": { schema: templateAdminSchema } } },
    404: { description: "Unknown repository" },
    502: { description: "Sync failed", content: { "application/json": { schema: errorSchema } } },
  },
});
const saveSourceRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/templates",
  middleware: [requireAction("repositories")] as const,
  request: { body: { required: true, content: { "application/json": { schema: storedSourceSchema } } } },
  responses: {
    200: { description: "Saved repository", content: { "application/json": { schema: templateAdminSchema } } },
    400: { description: "Invalid repository" },
    409: { description: "Provisioned, duplicate or missing repository" },
    502: { description: "Sync failed", content: { "application/json": { schema: errorSchema } } },
  },
});

export const templatesRoute = createRoute({
  method: "get",
  path: "/api/v1/templates",
  request: { query: z.object({ usage: z.literal("batch").optional() }) },
  responses: {
    200: {
      description: "Template catalog of the cloned repository",
      content: { "application/json": { schema: templateCatalogSchema } },
    },
    401: { description: "No session" },
  },
});

const schemaRoute = createRoute({
  method: "get",
  path: "/api/v1/templates/{templateRepoId}/{templateId}/schema",
  request: { params: z.object({ templateRepoId: z.string(), templateId: z.string() }) },
  responses: {
    200: {
      description: "JSON Schema (draft-07) of the template payload",
      content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
    },
    401: { description: "No session" },
    404: { description: "Unknown template", content: { "application/json": { schema: errorSchema } } },
  },
});

const templateRoute = createRoute({
  method: "get",
  path: "/api/v1/templates/{templateRepoId}/{templateId}",
  request: schemaRoute.request,
  responses: {
    ...schemaRoute.responses,
    200: {
      description: "Template directory, payload schema and optional example",
      content: {
        "application/json": {
          schema: z.object({
            path: z.string(),
            schema: z.record(z.string(), z.unknown()),
            example: z.unknown().optional(),
          }),
        },
      },
    },
  },
});

const fontsRoute = createRoute({
  method: "get",
  path: "/api/v1/fonts/{templateRepoId}",
  request: { params: z.object({ templateRepoId: z.string() }) },
  responses: {
    200: {
      description:
        "Font files of the template repository, served under /api/v1/repo/{templateRepoId}/{templateId}/{path}",
      content: { "application/json": { schema: z.array(z.string()) } },
    },
    401: { description: "No session" },
  },
});

const webhookRoute = createRoute({
  method: "post",
  path: "/api/webhooks/git/{templateRepoId}",
  request: { params: z.object({ templateRepoId: z.string() }) },
  // UPSTREAM: GitHub caps webhook payloads at 25 MB
  middleware: [bodyLimit({ maxSize: 25 * 1024 * 1024 })] as const,
  responses: {
    200: {
      description: "Template repository cloned again; any signed delivery triggers a sync",
      content: { "application/json": { schema: z.object({ commitSha: z.string() }) } },
    },
    401: {
      description: "X-Hub-Signature-256 or X-Gitlab-Token does not match webhookSecret",
      content: { "application/json": { schema: errorSchema } },
    },
    404: {
      description: "webhookSecret is not set",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

export const templateRoutes = new OpenAPIHono<AppEnv>()
  .openapi(templatesRoute, (c) =>
    c.json(
      [...templateRepos.values()].flatMap((repo) => templateCatalog(repo, c.get("templateGroups"))),
      200,
    ),
  )
  .openapi(adminTemplatesRoute, async (c) =>
    c.json(
      [...(await configuredSources(database)).values()].map((source) =>
        templateAdminStatus(source, c.get("templateGroups")),
      ),
      200,
    ),
  )
  .openapi(saveSourceRoute, async (c) => {
    const { edit, ...source } = c.req.valid("json");
    c.set("auditRepository", source.id);
    if (env.TEMPLATE_REPOSITORIES.some((item) => item.id === source.id)) return c.body(null, 409);
    const [saved] = edit
      ? await database.update(templateRepository).set(source).where(eq(templateRepository.id, source.id)).returning()
      : await database.insert(templateRepository).values(source).onConflictDoNothing().returning();
    if (!saved) return c.body(null, 409);
    try {
      await syncSource(source);
      return c.json(templateAdminStatus(source, c.get("templateGroups")), 200);
    } catch {
      return c.json({ error: "Git synchronization failed" }, 502);
    }
  })
  .openapi(adminTemplateSyncRoute, async (c) => {
    const source = (await configuredSources(database)).get(c.req.valid("param").templateRepoId);
    if (!source) return c.body(null, 404);
    c.set("auditRepository", source.id);
    try {
      await syncSource(source);
      return c.json(templateAdminStatus(source, c.get("templateGroups")), 200);
    } catch {
      return c.json({ error: "Git synchronization failed" }, 502);
    }
  })
  .openapi(schemaRoute, (c) => {
    const { templateRepoId, templateId } = c.req.valid("param");
    const template = usableTemplate(templateRepos.get(templateRepoId), templateId, c.get("templateGroups"));
    if (!template) return c.json({ error: "Unknown template" }, 404);
    return c.json(template.schema, 200);
  })
  .openapi(templateRoute, async (c) => {
    const { templateRepoId, templateId } = c.req.valid("param");
    const repo = templateRepos.get(templateRepoId);
    if (!repo) return c.json({ error: "Unknown template repository" }, 404);
    const template = usableTemplate(repo, templateId, c.get("templateGroups"));
    if (!template) return c.json({ error: "Unknown template" }, 404);
    const { path, schema } = template;
    const examplePath = `${path}/example.json`;
    const example: unknown = repo.files.has(examplePath)
      ? await Bun.file(join(repo.dir, examplePath)).json()
      : undefined;
    return c.json({ path, schema, example }, 200);
  })
  .openapi(fontsRoute, (c) => {
    const repo = templateRepos.get(c.req.valid("param").templateRepoId);
    if (!repo || ![...repo.templates.values()].some((t) => permitted(repo, t.path, c.get("templateGroups"), "use")))
      return c.json([], 200);
    return c.json(
      [...repo.files].filter((path) => path.startsWith("fonts/") && /\.(otf|ttf|ttc)$/i.test(path)),
      200,
    );
  });

export const gitWebhook = new OpenAPIHono<AppEnv>().openapi(webhookRoute, async (c) => {
  const source = env.TEMPLATE_REPOSITORIES.find((item) => item.id === c.req.valid("param").templateRepoId);
  if (!source?.webhookSecret) return c.json({ error: "Not found" }, 404);
  if (!verifyWebhook(source.webhookSecret, await c.req.text(), c.req.raw.headers)) {
    return c.json({ error: "Invalid signature" }, 401);
  }
  try {
    const { commitSha } = await syncSource(source);
    await recordAudit({
      actorId: null,
      channel: "webhook",
      action: "repo.sync",
      outcome: "succeeded",
      objectId: source.id + "/" + commitSha,
    });
    return c.json({ commitSha }, 200);
  } catch (error) {
    await recordAudit({
      actorId: null,
      channel: "webhook",
      action: "repo.sync",
      outcome: "failed",
      objectId: source.id,
    });
    throw error;
  }
});

// WHY: OpenAPI path parameters cannot span slashes, so the raw file route stays undocumented
export const repoFiles = new Hono<AppEnv>().get("/api/v1/repo/:templateRepoId/:templateId/*", (c) => {
  const repo = templateRepos.get(c.req.param("templateRepoId"));
  if (!repo) return c.json({ error: "Not found" }, 404);
  const path = decodeURIComponent(c.req.path.split("/").slice(6).join("/"));
  if (!canReadResource(repo, c.req.param("templateId"), path, c.get("templateGroups")))
    return c.json({ error: "Not found" }, 404);
  return new Response(Bun.file(join(repo.dir, path)), {
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
