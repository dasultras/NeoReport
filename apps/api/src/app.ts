import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { parseEnv } from "@neoreport/shared/env";
import { Scalar } from "@scalar/hono-api-reference";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "hono/bun";
import { auth } from "./auth";
import { mcpRoute } from "./mcp";
import { loadTemplateRepo, render, templateRepo, validatePayload } from "./templates";
import { verifyWebhook } from "./webhook";

const env = parseEnv(process.env);
const mcp = mcpRoute(env);
const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));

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
      description: "Signed-in user",
      content: { "application/json": { schema: z.object({ name: z.string(), email: z.email() }) } },
    },
    401: { description: "No session" },
  },
});

const errorSchema = z.object({ error: z.string() });

const templatesRoute = createRoute({
  method: "get",
  path: "/api/v1/templates",
  responses: {
    200: {
      description: "Template catalog of the cloned repository",
      content: {
        "application/json": {
          schema: z.array(z.object({ id: z.string(), title: z.string(), description: z.string().optional() })),
        },
      },
    },
    401: { description: "No session" },
  },
});

const schemaRoute = createRoute({
  method: "get",
  path: "/api/v1/templates/{templateId}/schema",
  request: { params: z.object({ templateId: z.string() }) },
  responses: {
    200: {
      description: "JSON Schema (draft-07) of the template payload",
      content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
    },
    401: { description: "No session" },
    404: { description: "Unknown template", content: { "application/json": { schema: errorSchema } } },
  },
});

const renderRoute = createRoute({
  method: "post",
  path: "/api/v1/render",
  // WHY: Typst receives the payload as one CLI argument, which Linux caps at 128 KiB
  middleware: [bodyLimit({ maxSize: 100 * 1024 })] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ templateId: z.string(), payload: z.record(z.string(), z.unknown()) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "PDF/A-3b with payload.json, schema.json and manifest.json attached",
      content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
    },
    401: { description: "No session" },
    404: { description: "Unknown template", content: { "application/json": { schema: errorSchema } } },
    413: { description: "Request body larger than 100 KiB" },
    422: {
      description: "Payload does not match the template schema",
      content: {
        "application/json": {
          schema: errorSchema.extend({
            details: z.array(z.object({ property: z.string().optional(), message: z.string().optional() })),
          }),
        },
      },
    },
  },
});

const fontsRoute = createRoute({
  method: "get",
  path: "/api/v1/fonts",
  responses: {
    200: {
      description: "Font files of the template repository, served under /api/v1/repo/{path}",
      content: { "application/json": { schema: z.array(z.string()) } },
    },
    401: { description: "No session" },
  },
});

const webhookRoute = createRoute({
  method: "post",
  path: "/api/webhooks/git",
  // UPSTREAM: GitHub caps webhook payloads at 25 MB
  middleware: [bodyLimit({ maxSize: 25 * 1024 * 1024 })] as const,
  responses: {
    200: {
      description: "Template repository cloned again; any signed delivery triggers a sync",
      content: { "application/json": { schema: z.object({ commitSha: z.string() }) } },
    },
    401: {
      description: "X-Hub-Signature-256 or X-Gitlab-Token does not match GIT_WEBHOOK_SECRET",
      content: { "application/json": { schema: errorSchema } },
    },
    404: {
      description: "GIT_WEBHOOK_SECRET is not set",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

export const app = new OpenAPIHono<{ Variables: { user: typeof auth.$Infer.Session.user } }>();

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.on(["GET", "HEAD"], "/.well-known/*", (c) => auth.handler(c.req.raw));
app.all("/api/mcp", bodyLimit({ maxSize: 1024 * 1024 }), (c) => mcp(c.req.raw));
app.use("/api/v1/*", async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  c.set("user", session.user);
  await next();
});

const routes = app
  .openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200))
  .openapi(webhookRoute, async (c) => {
    if (!env.GIT_WEBHOOK_SECRET) return c.json({ error: "Not found" }, 404);
    if (!verifyWebhook(env.GIT_WEBHOOK_SECRET, await c.req.text(), c.req.raw.headers)) {
      return c.json({ error: "Invalid signature" }, 401);
    }
    const { commitSha } = await loadTemplateRepo(env, dirname(templateRepo().dir));
    return c.json({ commitSha }, 200);
  })
  .openapi(meRoute, (c) => {
    const { name, email } = c.get("user");
    return c.json({ name, email }, 200);
  })
  .openapi(templatesRoute, (c) =>
    c.json(
      [...templateRepo().templates.values()]
        .map(({ id, title, description }) => ({ id, title, description }))
        .toSorted((a, b) => a.title.localeCompare(b.title, "de")),
      200,
    ),
  )
  .openapi(schemaRoute, (c) => {
    const template = templateRepo().templates.get(c.req.valid("param").templateId);
    if (!template) return c.json({ error: "Unknown template" }, 404);
    return c.json(template.schema, 200);
  })
  .openapi(fontsRoute, (c) =>
    c.json(
      [...templateRepo().files].filter((path) => path.startsWith("fonts/") && /\.(otf|ttf|ttc)$/i.test(path)),
      200,
    ),
  )
  .openapi(renderRoute, async (c) => {
    const { templateId, payload } = c.req.valid("json");
    const repo = templateRepo();
    const template = repo.templates.get(templateId);
    if (!template) return c.json({ error: "Unknown template" }, 404);
    const details = validatePayload(template, payload);
    if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);
    const pdf = await render(repo, template, payload);
    return c.body(pdf, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${templateId}.pdf"`,
    });
  });

// WHY: OpenAPI path parameters cannot span slashes, so the raw file route stays undocumented
app.get("/api/v1/repo/*", (c) => {
  const repo = templateRepo();
  const path = decodeURIComponent(c.req.path.slice("/api/v1/repo/".length));
  if (!repo.files.has(path)) return c.json({ error: "Not found" }, 404);
  return new Response(Bun.file(join(repo.dir, path)));
});

app.doc31("/api/openapi.json", { openapi: "3.1.0", info: { title: "NeoReport API", version: "1" } });
app.get("/api/docs", Scalar({ url: "/api/openapi.json" }));
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
app.use(
  "/assets/*",
  serveStatic({
    root: webDist,
    // WHY: Vite fingerprints asset names, and the browser Typst compiler alone is 28 MB
    onFound: (_, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
  }),
);
app.use(serveStatic({ root: webDist }));
app.get("*", serveStatic({ root: webDist, path: "index.html" }));

export type App = typeof routes;
