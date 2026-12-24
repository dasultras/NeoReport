import type { AppDatabase } from "@neoreport/shared/db";
import { member, organization } from "@neoreport/shared/db/schema";
import { and, eq } from "drizzle-orm";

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
export type Membership = { role: Role; roles?: string[]; organization: { id: string; name: string; slug: string } };

export const defaultOrganization = { name: "NeoReport", slug: "neoreport" };

export function canWrite(role: Role): boolean {
  return role === "admin" || role === "member";
}

export function isAdmin(role: Role): boolean {
  return role === "admin";
}

export async function provisionMembership(db: Pick<AppDatabase, "insert" | "select">, userId: string): Promise<void> {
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

export async function membership(userId: string, db: Pick<AppDatabase, "select">): Promise<Membership | undefined> {
  const [row] = await db
    .select({ role: member.role, id: organization.id, name: organization.name, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(and(eq(member.userId, userId), eq(organization.slug, defaultOrganization.slug)));
  if (!row) return undefined;
  const { role, ...rest } = row;
  const roles = role.split(",").map((key) => key.trim());
  const strongest = roles.includes("admin") ? "admin" : roles.includes("member") ? "member" : "reader";
  return { role: strongest, roles, organization: rest };
}
