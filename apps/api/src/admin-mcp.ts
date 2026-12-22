import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import {
  mcpRevocation,
  member,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  user,
} from "@neoreport/shared/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { writeAudit } from "./admin-audit";
import { database } from "./db";
import { errorSchema } from "./errors";
import { type AppEnv, requireAction } from "./rbac";

const grantSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userName: z.string(),
  clientId: z.string(),
  clientName: z.string().nullable(),
  scopes: z.array(z.string()),
  createdAt: z.iso.datetime(),
});

const accessRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/mcp-access",
  middleware: [requireAction("credentials")] as const,
  responses: {
    200: { description: "OAuth grants for MCP", content: { "application/json": { schema: z.array(grantSchema) } } },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
  },
});

const revokeRoute = createRoute({
  method: "delete",
  path: "/api/v1/admin/mcp-access/{grantId}",
  middleware: [requireAction("credentials")] as const,
  request: { params: z.object({ grantId: z.string().min(1) }) },
  responses: {
    204: { description: "MCP grant revoked" },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
    404: { description: "Unknown grant", content: { "application/json": { schema: errorSchema } } },
  },
});

export const adminMcpRoutes = new OpenAPIHono<AppEnv>()
  .openapi(accessRoute, async (c) => {
    const grants = await database
      .select({
        id: oauthConsent.id,
        userId: user.id,
        userName: user.name,
        clientId: oauthConsent.clientId,
        clientName: oauthClient.name,
        scopes: oauthConsent.scopes,
        createdAt: oauthConsent.createdAt,
      })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .innerJoin(user, eq(user.id, oauthConsent.userId))
      .innerJoin(member, eq(member.userId, user.id))
      .where(eq(member.organizationId, c.get("membership").organization.id))
      .orderBy(desc(oauthConsent.createdAt), oauthConsent.id);
    c.header("Cache-Control", "private, no-store");
    return c.json(
      grants.map((grant) => ({ ...grant, createdAt: grant.createdAt!.toISOString() })),
      200,
    );
  })
  .openapi(revokeRoute, async (c) => {
    const { grantId } = c.req.valid("param");
    const { organization } = c.get("membership");
    const revoked = await database.transaction(async (tx) => {
      const selectedGrant = tx
        .select({ userId: oauthConsent.userId, clientId: oauthConsent.clientId })
        .from(oauthConsent)
        .innerJoin(member, eq(member.userId, oauthConsent.userId))
        .where(and(eq(oauthConsent.id, grantId), eq(member.organizationId, organization.id)));
      const [grant] = await tx
        .delete(oauthConsent)
        .where(sql`(${oauthConsent.userId}, ${oauthConsent.clientId}) in (${selectedGrant})`)
        .returning({ userId: oauthConsent.userId, clientId: oauthConsent.clientId });
      if (!grant?.userId) return false;
      const { userId, clientId } = grant;
      await tx.insert(mcpRevocation).values({ userId, clientId }).onConflictDoNothing();
      await tx
        .delete(oauthAccessToken)
        .where(and(eq(oauthAccessToken.userId, userId), eq(oauthAccessToken.clientId, clientId)));
      await tx
        .delete(oauthRefreshToken)
        .where(and(eq(oauthRefreshToken.userId, userId), eq(oauthRefreshToken.clientId, clientId)));
      await writeAudit(tx, {
        actorId: c.get("user").id,
        action: "mcp.revoke",
        channel: c.get("dvelopHeaders") ? "develop" : "browser",
        outcome: "succeeded",
        objectId: grantId,
      });
      return true;
    });
    if (!revoked) return c.json({ error: "Unknown grant" }, 404);
    return c.body(null, 204);
  });
