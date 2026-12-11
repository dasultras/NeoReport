import { member, organization } from "@neoreport/shared/db/schema";
import { and, eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { auth } from "./auth";
import { database } from "./db";

export type Role = "admin" | "member" | "reader";
export type AppEnv = { Variables: { user: typeof auth.$Infer.Session.user } };

const defaultOrganization = { name: "NeoReport", slug: "neoreport" };

export function canWrite(role: Role): boolean {
  return role === "admin" || role === "member";
}

export function isAdmin(role: Role): boolean {
  return role === "admin";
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

async function organizationId(): Promise<string> {
  await database
    .insert(organization)
    .values({ id: crypto.randomUUID(), ...defaultOrganization, createdAt: new Date() })
    .onConflictDoNothing();
  const [row] = await database
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, defaultOrganization.slug));
  if (!row) throw new Error("Default organization was not created");
  return row.id;
}

async function upsertMember(userId: string, role: Role, overwrite: boolean): Promise<void> {
  const insert = database
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: await organizationId(), userId, role, createdAt: new Date() });
  await (overwrite
    ? insert.onConflictDoUpdate({ target: [member.organizationId, member.userId], set: { role } })
    : insert.onConflictDoNothing());
}

export async function assignRole(userId: string, role: Role): Promise<void> {
  await upsertMember(userId, role, true);
}

export async function membership(
  userId: string,
): Promise<{ role: Role; organization: { id: string; name: string; slug: string } }> {
  const find = () =>
    database
      .select({ role: member.role, id: organization.id, name: organization.name, slug: organization.slug })
      .from(member)
      .innerJoin(organization, eq(member.organizationId, organization.id))
      .where(and(eq(member.userId, userId), eq(organization.slug, defaultOrganization.slug)));
  let [row] = await find();
  if (!row) {
    // WHY: before roles every signed-in user could store; admins come only from IdP groups or an explicit assignment
    await upsertMember(userId, "member", false);
    [row] = await find();
  }
  if (!row) throw new Error(`Membership of ${userId} was not created`);
  const { role, ...rest } = row;
  return { role: strongest(role), organization: rest };
}

export const requireWriter = createMiddleware<AppEnv>(async (c, next) => {
  if (!canWrite((await membership(c.get("user").id)).role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!isAdmin((await membership(c.get("user").id)).role)) return c.json({ error: "Forbidden" }, 403);
  await next();
});
