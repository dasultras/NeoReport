import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import { member, organization, organizationRole } from "@neoreport/shared/db/schema";
import { claimAdmin } from "./admin-setup";
import { oidcMembers } from "./oidc-groups";
import { and, eq } from "drizzle-orm";
import { writeAudit } from "./audit";
import { actions, type AdminAction, systemRoles } from "./membership";
import { type AppEnv, requireAdmin } from "./rbac";

const path = "/api/v1/admin/roles";
const roleKey = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,62}$/)
  .refine((k) => k !== "constructor" && k !== "owner");
const permissions = z.array(z.enum(actions));
const revisionSchema = z.string().length(64);
const input = z.union([
  z.strictObject({ revision: revisionSchema, save: roleKey, permissions: permissions.min(1) }),
  z.strictObject({ revision: revisionSchema, assign: z.string().min(1), roles: z.array(roleKey).min(1) }),
  z.strictObject({ revision: revisionSchema, remove: roleKey, replacement: roleKey.optional() }),
]);
const state = z.object({
  viewerId: z.string(),
  revision: revisionSchema,
  roles: z.array(z.object({ key: z.string(), system: z.boolean(), permissions })),
  assignments: z.array(z.object({ userId: z.string(), roles: z.array(z.string()), oidc: z.boolean() })),
});

async function roleCatalog(db: Pick<AppDatabase, "select">, organizationId: string) {
  const rows = await db
    .select()
    .from(organizationRole)
    .where(eq(organizationRole.organizationId, organizationId))
    .orderBy(organizationRole.role);
  return [
    ...Object.entries(systemRoles).map(([key, list]) => ({ key, system: true, permissions: [...list] })),
    ...rows.map((row) => ({
      key: row.role,
      system: false,
      permissions: permissions.parse(JSON.parse(row.permission).administration),
    })),
  ];
}

export async function permissionsFor(db: AppDatabase, organizationId: string, roles: string[]): Promise<AdminAction[]> {
  if (roles.every((key) => Object.hasOwn(systemRoles, key)))
    return [...new Set(roles.flatMap((key) => systemRoles[key] ?? []))];
  const catalog = await roleCatalog(db, organizationId);
  return [...new Set(catalog.filter((r) => roles.includes(r.key)).flatMap((r) => r.permissions))];
}

async function roleState(db: Pick<AppDatabase, "select">, organizationId: string) {
  const roles = await roleCatalog(db, organizationId);
  const verified = new Set((await oidcMembers(db)).map((row) => row.userId));
  const users = await db
    .select({ userId: member.userId, role: member.role })
    .from(member)
    .where(eq(member.organizationId, organizationId))
    .orderBy(member.userId);
  const assignments = users.map(({ userId, role }) => ({ userId, roles: role.split(","), oidc: verified.has(userId) }));
  const revision = new Bun.CryptoHasher("sha256").update(JSON.stringify([roles, assignments])).digest("hex");
  return { roles, assignments, revision };
}

export function roleRoutes(db: AppDatabase) {
  return new OpenAPIHono<AppEnv>()
    .openapi(
      createRoute({
        method: "post",
        path: "/api/v1/admin/setup",
        request: {
          body: {
            required: true,
            content: { "application/json": { schema: z.strictObject({ token: z.string().regex(/^[0-9a-f]{64}$/) }) } },
          },
        },
        responses: {
          204: { description: "First administrator assigned" },
          403: { description: "Invalid or unavailable setup" },
        },
      }),
      async (c) => {
        if (c.get("dmsOnly") || c.get("apiKeyId")) return c.body(null, 403);
        const ok = await claimAdmin(db, c.get("user").id, c.req.valid("json").token);
        return ok ? c.body(null, 204) : c.body(null, 403);
      },
    )
    .openapi(
      createRoute({
        method: "get",
        path,
        middleware: requireAdmin,
        responses: {
          200: { description: "Roles and assignments", content: { "application/json": { schema: state } } },
        },
      }),
      async (c) => {
        c.header("Cache-Control", "private, no-store");
        return c.json(
          { viewerId: c.get("user").id, ...(await roleState(db, c.get("membership").organization.id)) },
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: "post",
        path,
        middleware: requireAdmin,
        request: { body: { required: true, content: { "application/json": { schema: input } } } },
        responses: {
          204: { description: "Saved" },
          409: { description: "Protected role, changed assignment or stale preview" },
        },
      }),
      async (c) => {
        const change = c.req.valid("json");
        const organizationId = c.get("membership").organization.id;
        const actorId = c.get("user").id;
        const ok = await db.transaction(async (tx) => {
          // INVARIANT: serialize the last-admin check and role replacement across all API instances.
          await tx
            .select({ id: organization.id })
            .from(organization)
            .where(eq(organization.id, organizationId))
            .for("update");
          const { revision, roles, assignments } = await roleState(tx, organizationId);
          if (
            revision !== change.revision ||
            !assignments.some((u) => u.userId === actorId && u.roles.includes("admin"))
          )
            return false;
          const known = (key: string) => roles.some((r) => r.key === key);
          const assign = (userId: string, keys: string[]) =>
            tx
              .update(member)
              .set({ role: [...new Set(keys)].toSorted().join(",") })
              .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
          if ("assign" in change) {
            const target = assignments.find((u) => u.userId === change.assign);
            if (!target?.oidc || !change.roles.every(known)) return false;
            if (
              !change.roles.includes("admin") &&
              !assignments.some((u) => u.oidc && u.userId !== target.userId && u.roles.includes("admin"))
            )
              return false;
            await assign(target.userId, change.roles);
          } else if ("save" in change) {
            if (Object.hasOwn(systemRoles, change.save)) return false;
            const permission = JSON.stringify({ administration: [...new Set(change.permissions)] });
            await tx
              .insert(organizationRole)
              .values({ id: crypto.randomUUID(), organizationId, role: change.save, permission })
              .onConflictDoUpdate({
                target: [organizationRole.organizationId, organizationRole.role],
                set: { permission, updatedAt: new Date() },
              });
          } else {
            const { remove, replacement } = change;
            if (
              !known(remove) ||
              Object.hasOwn(systemRoles, remove) ||
              replacement === remove ||
              (replacement && !known(replacement))
            )
              return false;
            const affected = assignments.filter((u) => u.roles.includes(remove));
            if (affected.length && !replacement) return false;
            if (replacement)
              await Promise.all(
                affected.map((u) =>
                  assign(
                    u.userId,
                    u.roles.map((key) => (key === remove ? replacement : key)),
                  ),
                ),
              );
            await tx
              .delete(organizationRole)
              .where(and(eq(organizationRole.organizationId, organizationId), eq(organizationRole.role, remove)));
          }
          await writeAudit(tx, {
            actorId,
            channel: "browser",
            action: "save" in change ? "role.save" : "assign" in change ? "role.assign" : "role.remove",
            objectId: JSON.stringify(change),
            outcome: "succeeded",
          });
          return true;
        });
        return ok ? c.body(null, 204) : c.body(null, 409);
      },
    );
}
