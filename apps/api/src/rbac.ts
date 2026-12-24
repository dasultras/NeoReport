import { render as renders } from "@neoreport/shared/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { z } from "@hono/zod-openapi";
import type { pendingLink } from "./dms-access";
import { auth } from "./auth";
import { type AdminAction, type Membership, canWrite, isAdmin } from "./membership";

export type AppEnv = {
  Variables: {
    user: typeof auth.$Infer.Session.user;
    membership: Membership;
    templateGroups: Set<string>;
    dvelopHeaders: Headers;
    dmsOnly?: boolean;
    dmsUseGroups?: string[];
    dmsLink?: z.infer<typeof pendingLink>;
    apiKeyId?: string;
    auditDmsVersion?: boolean;
    auditRepository?: string;
  };
};

export function renderOwner(c: Context<AppEnv>) {
  const apiKeyId = c.get("apiKeyId");
  return and(
    eq(renders.userId, c.get("user").id),
    apiKeyId ? eq(renders.apiKeyId, apiKeyId) : isNull(renders.apiKeyId),
  );
}

export const requireWriter = createMiddleware<AppEnv>(async (c, next) => {
  if (!canWrite(c.get("membership").role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!isAdmin(c.get("membership").role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});

export function requireAction(...allowed: AdminAction[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const { role, roles, organization: org } = c.get("membership");
    if (role === "admin") return next();
    if (roles?.some((key) => key !== "reader" && key !== "member")) {
      const checks = await Promise.all(
        allowed.map((action) =>
          auth.api.hasPermission({
            headers: c.req.raw.headers,
            body: { organizationId: org.id, permissions: { administration: [action] } },
          }),
        ),
      );
      if (checks.some((result) => result.success)) return next();
    }
    return c.json({ error: "Forbidden" }, 403);
  });
}
