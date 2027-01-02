import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/bun";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { user as users } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { Scalar } from "@scalar/hono-api-reference";
import { eq } from "drizzle-orm";
import type { Handler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { adminApiKeyRoutes } from "./admin-api-keys";
import { adminAuditRoutes } from "./admin-audit";
import { roleRoutes, permissionsFor } from "./admin-roles";
import { adminGroupRoutes } from "./admin-groups";
import { adminMcpRoutes } from "./admin-mcp";
import { auditAccess } from "./audit";
import { auditV1Requests } from "./audit-request";
import { templateReviewRoutes } from "./template-reviews";
import { adminOidcRoutes } from "./admin-oidc";
import { auth, handleAuthRequest, machineKeyConfigIds } from "./auth";
import { batchRoutes } from "./batch";
import { database } from "./db";
import { dmsRoutes } from "./dms";
import { pendingLink } from "./dms-access";
import { dvelopRoutes, dvelopUser } from "./dvelop";
import { mcpRoute } from "./mcp";
import { actions, canWrite, membership } from "./membership";
import type { AppEnv } from "./rbac";
import { renderRoute, renderRoutes } from "./render-routes";
import { adapter, batchDms, boss, pdfs } from "./services";
import { activeGroups, hasGrant } from "./template-access";
import { gitWebhook, repoFiles, templateRoutes, templatesRoute } from "./template-routes";
import { templateRepos } from "./templates";

const env = parseEnv(process.env);
const appOrigin = new URL(env.BETTER_AUTH_URL).origin;
const mcp = mcpRoute();
const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
const webIndex = Bun.file(join(webDist, "index.html"));
const appPath = env.APP_PATH;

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
            id: z.string(),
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

export const app = new OpenAPIHono<AppEnv>();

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
    const access = await membership(key.referenceId, database);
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
  const access = await membership(user.id, database);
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
  .route("/", gitWebhook)
  .openapi(meRoute, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { id, name, email } = c.get("user");
    const sessionSource = c.get("dvelopHeaders") ? "dvelop" : "oidc";
    const access = c.get("membership");
    const roles = access.roles ?? [access.role];
    return c.json(
      {
        id,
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
  .route("/", templateRoutes)
  .route("/", renderRoutes)
  .route("/", dmsRoutes({ database, adapter, configured: env.DMS_ADAPTER }))
  .route("/", batchRoutes({ boss, database, dms: batchDms, pdfs }))
  .route("/", templateReviewRoutes(database))
  .route("/", adminOidcRoutes)
  .route("/", adminApiKeyRoutes)
  .route("/", adminAuditRoutes(database))
  .route("/", adminGroupRoutes(database))
  .route("/", roleRoutes(database))
  .route("/", adminMcpRoutes)
  .route("/", dvelopRoutes);

app.route("/", repoFiles);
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
