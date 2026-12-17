import { member, organization, render as renders } from "@neoreport/shared/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { auth } from "./auth";
import { database } from "./db";

export type Role = "admin" | "member" | "reader";
type Membership = { role: Role; organization: { id: string; name: string; slug: string } };
export type AppEnv = {
  Variables: {
    user: typeof auth.$Infer.Session.user;
    membership: Membership;
    templateGroups: Set<string>;
    dvelopHeaders: Headers;
    apiKeyId?: string;
    auditDmsVersion?: boolean;
    auditRepository?: string;
  };
};

const defaultOrganization = { name: "NeoReport", slug: "neoreport" };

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

export function groupRole(
  groups: string[],
  config: { admin: string[]; user: string[]; reader: string[] },
): Role | undefined {
  const inAny = (configured: string[]) => configured.some((group) => groups.includes(group));
  if (inAny(config.admin)) return "admin";
  if (inAny(config.user)) return "member";
  return inAny(config.reader) ? "reader" : undefined;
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
  return { role: strongest(role), organization: rest };
}

export const requireWriter = createMiddleware<AppEnv>(async (c, next) => {
  if (!canWrite(c.get("membership").role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!isAdmin(c.get("membership").role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});
