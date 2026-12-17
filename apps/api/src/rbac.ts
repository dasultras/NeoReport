import { member, organization, render as renders } from "@neoreport/shared/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { z } from "@hono/zod-openapi";
import type { pendingLink } from "./dms-access";
import type { auth } from "./auth";
import { database } from "./db";

export const actions = ["groups", "repositories", "audit", "batches", "credentials"] as const;
export type AdminAction = (typeof actions)[number];
export const systemRoles: Record<string, readonly AdminAction[]> = {
  admin: actions,
  member: [],
  reader: [],
  "group-manager": ["groups"],
  "repo-admin": ["repositories"],
};

export type Role = "admin" | "member" | "reader";
type Membership = { role: Role; roles?: string[]; organization: { id: string; name: string; slug: string } };
export type AppEnv = {
  Variables: {
    user: typeof auth.$Infer.Session.user;
    membership: Membership;
    templateGroups: Set<string>;
    dvelopHeaders: Headers;
    dmsUseGroups?: string[];
    dmsLink?: z.infer<typeof pendingLink>;
    apiKeyId?: string;
    auditDmsVersion?: boolean;
    auditRepository?: string;
  };
};

export const defaultOrganization = { name: "NeoReport", slug: "neoreport" };

export function canWrite(role: Role): boolean {
  return role === "admin" || role === "member";
}

export function isAdmin(role: Role): boolean {
  return role === "admin";
}

export function renderOwner(c: Context<AppEnv>) {
  const apiKeyId = c.get("apiKeyId");
  return and(
    eq(renders.userId, c.get("user").id),
    apiKeyId ? eq(renders.apiKeyId, apiKeyId) : isNull(renders.apiKeyId),
  );
}

// WHY: Better Auth stores several roles comma-separated; unknown roles get the least privilege
function strongest(roles: string): Role {
  const list = new Set(roles.split(",").map((role) => role.trim()));
  if (list.has("admin")) return "admin";
  return list.has("member") ? "member" : "reader";
}

export async function provisionMembership(
  db: Pick<typeof database, "insert" | "select">,
  userId: string,
): Promise<void> {
  await db
    .insert(organization)
    .values({ id: crypto.randomUUID(), ...defaultOrganization, createdAt: new Date() })
    .onConflictDoNothing();
  const [row] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, defaultOrganization.slug));
  if (!row) throw new Error("Default organization was not created");
  await db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: row.id, userId, role: "member", createdAt: new Date() })
    .onConflictDoNothing();
}

export async function membership(
  userId: string,
  db: Pick<typeof database, "select"> = database,
): Promise<Membership | undefined> {
  const [row] = await db
    .select({ role: member.role, id: organization.id, name: organization.name, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(and(eq(member.userId, userId), eq(organization.slug, defaultOrganization.slug)));
  if (!row) return undefined;
  const { role, ...rest } = row;
  return { role: strongest(role), roles: role.split(",").map((key) => key.trim()), organization: rest };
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
      const { auth } = await import("./auth");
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
