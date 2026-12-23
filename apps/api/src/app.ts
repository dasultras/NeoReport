import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/bun";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { AlfrescoPermissionError, AlfrescoPartialWriteError, createAlfrescoAdapter } from "@neoreport/adapter-alfresco";
import {
  createPaperlessAdapter,
  PaperlessTaskFailedError,
  PaperlessUploadUnknownError,
} from "@neoreport/adapter-paperless";
import {
  templateRepository,
  render as renders,
  renderStatus,
  renderTarget,
  user as users,
} from "@neoreport/shared/db/schema";
import {
  DmsConflictError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  extractDmsProperties,
  prefillFromDms,
  schemaMappings,
} from "@neoreport/shared/dms";
import { parseEnv, templateSourceSchema, type TemplateSource } from "@neoreport/shared/env";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { Scalar } from "@scalar/hono-api-reference";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { Handler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { PgBoss } from "pg-boss";
import { adminApiKeyRoutes } from "./admin-api-keys";
import { adminAuditRoutes } from "./admin-audit";
import { roleRoutes, permissionsFor } from "./admin-roles";
import { adminGroupRoutes } from "./admin-groups";
import { adminMcpRoutes } from "./admin-mcp";
import { auditV1Requests, recordAudit } from "./audit-request";
import { reconcilePublished } from "./reviews";
import { templateReviewRoutes } from "./template-reviews";
import { adminOidcRoutes } from "./admin-oidc";
import { currentOidcIdentity } from "./oidc-groups";
import { oidcProvider } from "./oidc-provider";
import { auth, handleAuthRequest, machineKeyConfigIds, oidcAuth } from "./auth";
import { batchRoutes } from "./batch";
import { database } from "./db";
import { hashOperation, versionPayload } from "./dms-documents";
import { errorMessage, errorSchema } from "./errors";
import { pendingLink } from "./dms-access";
import { dvelopRoutes, dvelopUser } from "./dvelop";
import { mcpRoute } from "./mcp";
import { PdfTooLargeError, createPdfStore, pdfHeaders } from "./pdf-store";
import { type AppEnv, actions, canWrite, membership, renderOwner, requireAction, requireWriter } from "./rbac";
import {
  type TemplateRepo,
  loadTemplateRepo,
  payloadMaxBytes,
  render,
  templateRepos,
  templatesDir,
  validatePayload,
} from "./templates";
import { auditAccess } from "./admin-audit";
import { activeGroups, hasGrant, localGroupKeys, permitted, usableTemplate, canReadResource } from "./template-access";
import { verifyWebhook } from "./webhook";

const env = parseEnv(process.env);
const appOrigin = new URL(env.BETTER_AUTH_URL).origin;
const mcp = mcpRoute();
export const boss = new PgBoss(env.DATABASE_URL);
export const pdfs = createPdfStore(env);
const alfresco =
  env.DMS_ADAPTER === "alfresco"
    ? createAlfrescoAdapter({
        baseUrl: env.ALFRESCO_URL,
        appUrl: env.ALFRESCO_APP_URL,
        accessToken: async (headers: Headers) => {
          const configured = await oidcAuth();
          const accounts = await configured.api.listUserAccounts({ headers });
          const { issuer } = await oidcProvider(database);
          const account = accounts.find(
            ({ providerId, accountId }) => providerId === "oidc" && currentOidcIdentity(accountId, issuer),
          );
          if (!account) throw new Error("Missing OIDC account");
          const { accessToken } = await configured.api.getAccessToken({ headers, body: { accountId: account.id } });
          if (!accessToken) throw new Error("Missing Alfresco access token");
          return accessToken;
        },
      })
    : undefined;
export const batchDms =
  env.DMS_ADAPTER === "paperless"
    ? createPaperlessAdapter({ baseUrl: env.PAPERLESS_URL, token: env.PAPERLESS_TOKEN })
    : undefined;
const adapter = alfresco ?? batchDms;
const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
const webIndex = Bun.file(join(webDist, "index.html"));
const appPath = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "";

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  responses: {
    200: {
      description: "Liveness",
      content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
    },
  },
});

const meRoute = createRoute({
  method: "get",
  path: "/api/v1/me",
  responses: {
    200: {
      description: "Signed-in user with the role in the default organization",
      content: {
        "application/json": {
          schema: z.object({
            name: z.string(),
            email: z.email(),
            sessionSource: z.enum(["dvelop", "oidc"]),
            canReview: z.boolean(),
            dmsLink: pendingLink.optional(),
            role: z.enum(["admin", "member", "reader"]),
            roles: z.array(z.string()),
            permissions: z.array(z.enum(actions)),
            organization: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
          }),
        },
      },
    },
    401: { description: "No session" },
    403: { description: "Missing organization membership or d.velop role" },
  },
});

const payloadLimit = bodyLimit({ maxSize: payloadMaxBytes });
const invalidPayloadSchema = errorSchema.extend({
  details: z.array(z.object({ property: z.string().optional(), message: z.string().optional() })),
});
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

const templatesRoute = createRoute({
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

const renderRoute = createRoute({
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
  middleware: [payloadLimit, requireWriter] as const,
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
      description: "DMS version changed or Paperless upload still in progress. Retry with the same renderId.",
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const app = new OpenAPIHono<AppEnv>();

function templateCatalog(repo: TemplateRepo, groups: ReadonlySet<string>) {
  return [...repo.templates.values()]
    .filter((template) => permitted(repo, template.path, groups, "use", "catalog"))
    .map(({ id, title, description }) => ({
      templateRepoId: repo.source.id,
      repositoryName: repo.source.name,
      id,
      title,
      description,
    }))
    .toSorted((a, b) => a.title.localeCompare(b.title, "de"));
}

export async function syncSource(source: TemplateSource) {
  const repo = await loadTemplateRepo(source, templatesDir, await localGroupKeys(database));
  await reconcilePublished(database, repo);
  return repo;
}

export async function configuredSources() {
  const sources = new Map((await database.select().from(templateRepository)).map((source) => [source.id, source]));
  for (const source of env.TEMPLATE_REPOSITORIES) sources.set(source.id, source);
  return sources;
}

function templateAdminStatus(source: TemplateSource, groups: ReadonlySet<string>) {
  const { id, name, branch } = source;
  const locked = env.TEMPLATE_REPOSITORIES.some((item) => item.id === id);
  const repo = templateRepos.get(id);
  return {
    id,
    name,
    branch,
    locked,
    url: locked ? undefined : source.url,
    commitSha: repo?.commitSha,
    loadedAt: repo?.loadedAt,
    typstVersion: repo?.typstVersion,
    templates: repo ? templateCatalog(repo, groups) : [],
  };
}

app.on(["GET", "POST"], "/api/auth/*", (c) => handleAuthRequest(c.req.raw));
app.on(["GET", "HEAD"], "/.well-known/*", (c) => auth.handler(c.req.raw));
app.all("/api/mcp", bodyLimit({ maxSize: 1024 * 1024 }), (c) => mcp(c.req.raw));

const keyRenderReads = /^\/api\/v1\/renders\/[0-9A-Fa-f-]{36}(?:\/pdf)?$/u;
const keyBatchReads = /^\/api\/v1\/batches(?:\/[0-9A-Fa-f-]{36}(?:\/items\/[0-9A-Fa-f-]{36}\/pdf)?)?$/u;
const keyBatchWrites = /^\/api\/v1\/batches(?:\/[0-9A-Fa-f-]{36}\/retry)?$/u;

app.use("/api/v1/*", async (c, next) => {
  const secret = c.req.header("x-api-key");
  if (secret !== undefined) {
    const { method, path } = c.req;
    const renderAllowed = method === "POST" ? path === renderRoute.path : method === "GET" && keyRenderReads.test(path);
    const batchAllowed = method === "POST" ? keyBatchWrites.test(path) : method === "GET" && keyBatchReads.test(path);
    if (!renderAllowed && !batchAllowed) return c.json({ error: "Forbidden" }, 403);
    if (!secret) return c.json({ error: "Unauthorized" }, 401);
    const { key } = await auth.api.verifyApiKey({ body: { key: secret } });
    if (!key?.enabled) return c.json({ error: "Unauthorized" }, 401);
    if (key.configId !== machineKeyConfigIds.batch && !(renderAllowed && key.configId === machineKeyConfigIds.render)) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const access = await membership(key.referenceId);
    if (!access || !canWrite(access.role)) return c.json({ error: "Forbidden" }, 403);
    const [issuer] = await database.select().from(users).where(eq(users.id, key.referenceId));
    if (!issuer) return c.json({ error: "Forbidden" }, 403);
    c.set("user", issuer);
    c.set("membership", { ...access, role: "member", roles: ["member"] });
    c.set("apiKeyId", key.id);
    c.header("Cache-Control", "private, no-store");
    return next();
  }
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const { method, path } = c.req;
  const origin = c.req.header("Origin");
  if (
    (path.startsWith("/api/v1/admin/") ||
      path.startsWith("/api/v1/template-reviews/") ||
      path === "/api/v1/dms-link") &&
    method !== "GET" &&
    method !== "HEAD" &&
    origin &&
    origin !== appOrigin
  )
    return c.json({ error: "Forbidden origin" }, 403);
  const dvelop = path === "/api/v1/dms-link" ? undefined : await dvelopUser(c, session?.user);
  if (dvelop instanceof Response) return dvelop;
  const user = dvelop?.user ?? session?.user;
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  if (!session && path.startsWith("/api/v1/template-reviews")) return c.json({ error: "OIDC sign-in required" }, 403);
  const access = await membership(user.id);
  if (!access) return c.json({ error: "Forbidden" }, 403);
  c.set("user", user);
  c.set(
    "membership",
    session ? access : { organization: access.organization, role: access.role === "reader" ? "reader" : "member" },
  );
  if (!session) c.set("dmsOnly", true);
  if (dvelop?.headers) c.set("dvelopHeaders", dvelop.headers);
  if (dvelop?.useGroups.length) c.set("dmsUseGroups", dvelop.useGroups);
  await next();
});
app.use("/api/v1/*", auditV1Requests);
app.use("/api/v1/*", async (c, next) => {
  const groups = await activeGroups(database, c.get("user").id, { dmsOnly: c.get("dmsOnly") });
  // INVARIANT: background jobs cannot revalidate a live DMS session.
  const batch =
    c.req.path.startsWith("/api/v1/batches") ||
    (c.req.path === templatesRoute.path && c.req.query("usage") === "batch");
  if (!batch) {
    for (const key of c.get("dmsUseGroups") ?? []) groups.include(key, "dms");
  }
  c.set("templateGroups", groups);
  try {
    await next();
  } finally {
    const key = c.get("apiKeyId");
    await auditAccess(
      database,
      groups,
      key ?? c.get("user").id,
      key ? "api" : c.get("dvelopHeaders") ? "develop" : "browser",
    ).catch(() => console.error("Could not audit template access"));
  }
});

const routes = app
  .openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200))
  .openapi(webhookRoute, async (c) => {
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
  })
  .openapi(meRoute, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { name, email } = c.get("user");
    const sessionSource = c.get("dvelopHeaders") ? "dvelop" : "oidc";
    const access = c.get("membership");
    const roles = access.roles ?? [access.role];
    return c.json(
      {
        name,
        email,
        sessionSource,
        canReview:
          sessionSource === "oidc" &&
          [...templateRepos.values()].some(
            (repo) =>
              hasGrant(repo, c.get("templateGroups"), "edit") || hasGrant(repo, c.get("templateGroups"), "publish"),
          ),
        dmsLink: c.get("dmsLink"),
        ...access,
        roles,
        permissions: await permissionsFor(database, access.organization.id, roles),
      },
      200,
    );
  })
  .openapi(templatesRoute, (c) =>
    c.json(
      [...templateRepos.values()].flatMap((repo) => templateCatalog(repo, c.get("templateGroups"))),
      200,
    ),
  )
  .openapi(adminTemplatesRoute, async (c) =>
    c.json(
      [...(await configuredSources()).values()].map((source) => templateAdminStatus(source, c.get("templateGroups"))),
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
    const source = (await configuredSources()).get(c.req.valid("param").templateRepoId);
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
  })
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
    if (row.dms === "paperless" && row.status === "pending") row.dmsObjectId = null;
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
  })
  .openapi(dmsStatusRoute, (c) =>
    c.json(env.DMS_ADAPTER ? { enabled: true, adapter: env.DMS_ADAPTER } : { enabled: false }, 200),
  )
  .openapi(alfrescoRoute, async (c) => {
    if (!alfresco) return c.body(null, 404);
    try {
      const node = await alfresco.getContext(c.req.raw.headers, c.req.valid("param").objectId);
      const templateId = node.properties["nr:templateId"];
      const templateRepoId = node.properties["nr:templateRepoId"];
      if (
        !node.isFolder &&
        (!node.managed ||
          typeof templateId !== "string" ||
          typeof templateRepoId !== "string" ||
          !usableTemplate(templateRepos.get(templateRepoId), templateId, c.get("templateGroups")))
      )
        return c.body(null, 404);
      return c.json(
        {
          name: node.name,
          isFolder: node.isFolder,
          templateRepoId: node.managed && typeof templateRepoId === "string" ? templateRepoId : undefined,
          templateId: node.managed && typeof templateId === "string" ? templateId : undefined,
        },
        200,
      );
    } catch (error) {
      if (error instanceof DmsSessionExpiredError) return c.body(null, 401);
      return c.body(
        null,
        error instanceof AlfrescoPermissionError ? 403 : error instanceof DmsNotFoundError ? 404 : 502,
      );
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
      if (alfresco) {
        const node = await alfresco.getContext(headers, objectId);
        const { properties, managed, versionId, isFolder, name } = node;
        const context = { objectId: node.objectId, versionId, isFolder, name, canWrite: node.canWrite };
        if (!isFolder) {
          if (
            !managed ||
            !versionId ||
            properties["nr:templateRepoId"] !== templateRepoId ||
            properties["nr:templateId"] !== templateId
          )
            return c.json({ error: "Not a matching NeoReport document" }, 404);
          const pdf = await alfresco.getDocumentPdf(headers, objectId, { versionId });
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
        }
        return c.json({ context, payload: prefillFromDms(template.schema, properties) }, 200);
      }
      const { objectId: id, properties } = await adapter.getContext(headers, objectId, repositoryId);
      return c.json({ context: { objectId: id }, payload: prefillFromDms(template.schema, properties) }, 200);
    } catch (error) {
      if (error instanceof AlfrescoPermissionError) return c.body(null, 403);
      if (error instanceof DmsSessionExpiredError) return c.body(null, 401);
      return c.json({ error: errorMessage(error) }, error instanceof DmsNotFoundError ? 404 : 502);
    }
  })
  .openapi(dmsEnvelopeRoute, async (c) => {
    if (!adapter) return c.json({ error: "No DMS configured" }, 404);
    const { repositoryId, versionId } = c.req.valid("query");
    let pdf: ArrayBuffer;
    try {
      pdf = await adapter.getDocumentPdf(c.req.raw.headers, c.req.valid("param").objectId, { repositoryId, versionId });
    } catch (error) {
      if (error instanceof AlfrescoPermissionError) return c.body(null, 403);
      if (error instanceof DmsSessionExpiredError) return c.body(null, 401);
      if (error instanceof DmsNotFoundError) return c.json({ error: "Unknown DMS object" }, 404);
      return c.json({ error: errorMessage(error) }, 502);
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
        dmsObjectId: alfresco ? objectId : undefined,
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
    let taskId = batchDms && row.status === "pending" ? row.objectId : null;
    const finish = (values: Partial<typeof renders.$inferInsert>) => {
      const ownTask = taskId ? eq(renders.dmsObjectId, taskId) : isNull(renders.dmsObjectId);
      return database
        .update(renders)
        .set(values)
        .where(
          and(
            eq(renders.id, row.id),
            ne(renders.status, "succeeded"),
            batchDms && values.status === "failed" ? ownTask : undefined,
          ),
        );
    };

    const pending = () =>
      c.json({ error: "Paperless upload in progress", reason: "in-progress" as const, renderId: row.id }, 409);
    if (!created && renderId) {
      try {
        if (batchDms && row.status === "succeeded" && row.objectId) {
          return c.json({ renderId, objectId: row.objectId, href: batchDms.href(row.objectId) }, 200);
        }
        if (alfresco && row.status === "succeeded" && row.objectId) {
          const { href, name } = await alfresco.getContext(headers, row.objectId);
          return c.json(
            { renderId, fileName: name, objectId: row.objectId, versionId: row.versionId ?? undefined, href },
            200,
          );
        }
        const stored =
          (await adapter.findByUniqueTag(headers, row.id, repositoryId)) ??
          (taskId && batchDms ? await batchDms.taskResult(taskId) : undefined);
        if (stored) {
          await finish({
            status: "succeeded",
            error: null,
            dmsObjectId: stored.objectId,
            dmsVersionId: stored.versionId,
          });
          return c.json({ renderId: row.id, ...stored }, 200);
        }
        if (taskId) return pending();
      } catch (error) {
        if (error instanceof AlfrescoPermissionError) return c.body(null, 403);
        if (error instanceof DmsSessionExpiredError) return c.body(null, 401);
        if (error instanceof PaperlessTaskFailedError) {
          await finish({ status: "failed", error: errorMessage(error), dmsObjectId: null });
        }
        return c.json({ error: errorMessage(error), renderId: row.id }, 502);
      }
      if (batchDms) {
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
      if (alfresco) {
        properties["nr:templateRepoId"] = templateRepoId;
        properties["nr:templateId"] = templateId;
        if (target === "version") {
          for (const { read, write } of schemaMappings(template.schema)) {
            if (write && read === write) properties[write] ??= "";
          }
        }
      }
      const upload = { ...request, renderId: row.id, fileName, pdf, properties };
      const stored = batchDms
        ? await batchDms.store(headers, upload, async (id) => {
            // INVARIANT: the pending Paperless object is the consumption task until it yields a document.
            taskId = id;
            await finish({ dmsObjectId: id });
          })
        : await adapter.store(headers, upload);
      await finish({ status: "succeeded", error: null, dmsObjectId: stored.objectId, dmsVersionId: stored.versionId });
      return c.json({ renderId: row.id, ...stored }, 201);
    } catch (error) {
      if (error instanceof AlfrescoPartialWriteError) {
        await finish({
          status: "failed",
          error: errorMessage(error),
          dmsObjectId: error.stored.objectId,
          dmsVersionId: error.stored.versionId,
        });
        return c.json(
          { error: "Alfresco saved the PDF but did not complete the update", renderId: row.id, partial: true },
          502,
        );
      }
      if (error instanceof PaperlessUploadUnknownError || (taskId && !(error instanceof PaperlessTaskFailedError)))
        return pending();
      await finish({ status: "failed", error: errorMessage(error), dmsObjectId: batchDms ? null : undefined });
      if (error instanceof DmsValidationError)
        return c.json({ error: "Invalid DMS properties", details: error.fields }, 422);
      if (error instanceof AlfrescoPermissionError) return c.body(null, 403);
      if (error instanceof DmsSessionExpiredError) return c.body(null, 401);
      if (error instanceof DmsNotFoundError) return c.json({ error: "Unknown DMS object" }, 404);
      return c.json({ error: errorMessage(error), renderId: row.id }, error instanceof DmsConflictError ? 409 : 502);
    }
  })
  .route("/", batchRoutes({ boss, database, dms: batchDms, pdfs }))
  .route("/", templateReviewRoutes(database))
  .route("/", adminOidcRoutes)
  .route("/", adminApiKeyRoutes)
  .route("/", adminAuditRoutes(database))
  .route("/", adminGroupRoutes(database))
  .route("/", roleRoutes(database))
  .route("/", adminMcpRoutes)
  .route("/", dvelopRoutes);

// WHY: OpenAPI path parameters cannot span slashes, so the raw file route stays undocumented
app.get("/api/v1/repo/:templateRepoId/:templateId/*", (c) => {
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

app.doc31("/api/openapi.json", { openapi: "3.1.0", info: { title: "NeoReport API", version: "1" } });
app.get("/api/docs", Scalar({ url: `${appPath}/api/openapi.json` }));
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
app.use(
  "/assets/*",
  serveStatic({
    root: webDist,
    // WHY: Vite fingerprints asset names, and the browser Typst compiler alone is 28 MB
    onFound: (_, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
  }),
);
const serveWebIndex: Handler<AppEnv> = async (c) => {
  if (!(await webIndex.exists())) return c.notFound();
  const response = new Response(webIndex, { headers: { "Content-Type": webIndex.type } });
  if (!appPath) return response;
  return new HTMLRewriter()
    .on("base", {
      element: (element) => {
        element.setAttribute("href", `${appPath}/`);
      },
    })
    .transform(response);
};

app.on("GET", ["/", "/index.html"], serveWebIndex);
app.use(serveStatic({ root: webDist }));
app.get("*", serveWebIndex);

export type App = typeof routes;
