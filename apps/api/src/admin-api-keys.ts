import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { apikey } from "@neoreport/shared/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { writeAudit } from "./admin-audit";
import { auth, machineKeyConfigIds, machineKeyNameMaxLength, machineKeyScope } from "./auth";
import { database } from "./db";
import { errorSchema } from "./errors";
import { type AppEnv, requireAction } from "./rbac";

const path = "/api/v1/admin/api-keys";
const metadataSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: machineKeyScope,
  start: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});

const listRoute = createRoute({
  method: "get",
  path,
  middleware: [requireAction("credentials")] as const,
  responses: {
    200: { description: "Active API keys", content: { "application/json": { schema: z.array(metadataSchema) } } },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
  },
});

const createKeyRoute = createRoute({
  method: "post",
  path,
  middleware: [requireAction("credentials")] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            name: z
              .string()
              .trim()
              .min(1)
              .max(machineKeyNameMaxLength)
              .refine((value) => !value.includes("\0")),
            scope: machineKeyScope,
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "Created API key and its one-time secret",
      content: { "application/json": { schema: z.object({ key: metadataSchema, secret: z.string() }) } },
    },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
  },
});

const revokeKeyRoute = createRoute({
  method: "delete",
  path: `${path}/{keyId}`,
  middleware: [requireAction("credentials")] as const,
  request: {
    params: z.object({
      keyId: z
        .string()
        .min(1)
        .max(128)
        .refine((value) => !value.includes("\0")),
    }),
  },
  responses: {
    204: { description: "API key revoked" },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
    404: {
      description: "Unknown active key",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const activeKey = and(eq(apikey.enabled, true), inArray(apikey.configId, Object.values(machineKeyConfigIds)));

export const adminApiKeyRoutes = new OpenAPIHono<AppEnv>()
  .openapi(listRoute, async (c) => {
    const rows = await database
      .select({
        id: apikey.id,
        name: apikey.name,
        configId: apikey.configId,
        start: apikey.start,
        createdAt: apikey.createdAt,
        lastUsedAt: apikey.lastRequest,
      })
      .from(apikey)
      .where(activeKey)
      .orderBy(desc(apikey.createdAt));
    return c.json(
      rows.flatMap(({ id, name, configId, start, createdAt, lastUsedAt }) => {
        const scope = machineKeyScope.options.find((option) => machineKeyConfigIds[option] === configId);
        return name && scope
          ? [
              {
                id,
                name,
                scope,
                start,
                createdAt: createdAt.toISOString(),
                lastUsedAt: lastUsedAt?.toISOString() ?? null,
              },
            ]
          : [];
      }),
      200,
    );
  })
  .openapi(createKeyRoute, async (c) => {
    const { name, scope } = c.req.valid("json");
    const actorId = c.get("user").id;
    const {
      id,
      key: secret,
      start,
      createdAt,
    } = await auth.api.createApiKey({
      body: { configId: machineKeyConfigIds[scope], userId: actorId, name },
    });
    await writeAudit(database, {
      actorId,
      action: "api-key.create",
      channel: c.get("dvelopHeaders") ? "develop" : "browser",
      outcome: "succeeded",
      objectId: id,
    }).catch(() => console.error("Could not audit API key creation"));
    return c.json(
      { key: { id, name, scope, start, createdAt: createdAt.toISOString(), lastUsedAt: null }, secret },
      201,
      {
        "Cache-Control": "no-store",
      },
    );
  })
  .openapi(revokeKeyRoute, async (c) => {
    const { keyId } = c.req.valid("param");
    const revoked = await database.transaction(async (tx) => {
      const [row] = await tx
        .update(apikey)
        .set({ enabled: false, updatedAt: new Date() })
        .where(and(eq(apikey.id, keyId), activeKey))
        .returning({ id: apikey.id });
      if (!row) return false;
      await writeAudit(tx, {
        actorId: c.get("user").id,
        action: "api-key.revoke",
        channel: c.get("dvelopHeaders") ? "develop" : "browser",
        outcome: "succeeded",
        objectId: row.id,
      });
      return true;
    });
    if (!revoked) return c.json({ error: "Unknown active key" }, 404);
    return c.body(null, 204);
  });
