import { fileURLToPath } from "node:url";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { serveStatic } from "hono/bun";
import { auth } from "./auth";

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

export const app = new OpenAPIHono<{ Variables: { user: typeof auth.$Infer.Session.user } }>();

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.use("/api/v1/*", async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  c.set("user", session.user);
  await next();
});

const routes = app
  .openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200))
  .openapi(meRoute, (c) => {
    const { name, email } = c.get("user");
    return c.json({ name, email }, 200);
  });

app.doc31("/api/openapi.json", { openapi: "3.1.0", info: { title: "NeoReport API", version: "1" } });
app.get("/api/docs", Scalar({ url: "/api/openapi.json" }));
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
app.use(serveStatic({ root: webDist }));
app.get("*", serveStatic({ root: webDist, path: "index.html" }));

export type App = typeof routes;
