import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import { groupMapping, groupMember, localGroup, member, user } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq } from "drizzle-orm";
import { writeAudit, type AuditAction } from "./admin-audit";
import { type AppEnv, requireAdmin } from "./rbac";
import { groupKey } from "./template-access";

const path = "/api/v1/admin/groups";
const admin = { middleware: requireAdmin };
const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("\0"));
const group = z.strictObject({ key: z.string().regex(groupKey), name });
const mapping = z.object({ issuer: z.string(), externalGroup: name });
const update = z.union([
  z.strictObject({ name }),
  z.strictObject({ addUser: z.string().min(1) }),
  z.strictObject({ removeUser: z.string().min(1) }),
  z.strictObject({ addMapping: name }),
  z.strictObject({ removeMapping: mapping }),
]);
const result = {
  description: "Local group ID",
  content: { "application/json": { schema: z.object({ id: z.uuid() }) } },
};
const listRoute = createRoute({
  method: "get",
  path,
  ...admin,
  responses: {
    200: {
      description: "Local groups and users",
      content: {
        "application/json": {
          schema: z.object({
            groups: z.array(group.extend({ id: z.uuid(), members: z.array(z.string()), mappings: z.array(mapping) })),
            users: z.array(z.object({ id: z.string(), name: z.string(), email: z.string() })),
          }),
        },
      },
    },
    403: { description: "Forbidden" },
  },
});
const createGroup = createRoute({
  method: "post",
  path,
  ...admin,
  request: { body: { required: true, content: { "application/json": { schema: group } } } },
  responses: { 201: result, 409: { description: "Duplicate group key" }, 403: { description: "Forbidden" } },
});
const changeGroup = createRoute({
  method: "post",
  path: `${path}/{id}`,
  ...admin,
  request: {
    params: z.object({ id: z.uuid() }),
    body: { required: true, content: { "application/json": { schema: update } } },
  },
  responses: { 200: result, 404: { description: "Group or user not found" }, 403: { description: "Forbidden" } },
});

export function adminGroupRoutes(db: AppDatabase) {
  return new OpenAPIHono<AppEnv>()
    .openapi(listRoute, async (c) => {
      const [groups, users, members, mappings] = await Promise.all([
        db.select().from(localGroup).orderBy(localGroup.name),
        db
          .select({ id: user.id, name: user.name, email: user.email })
          .from(user)
          .innerJoin(member, eq(member.userId, user.id))
          .where(eq(member.organizationId, c.get("membership").organization.id))
          .orderBy(user.name),
        db.select().from(groupMember),
        db.select().from(groupMapping),
      ]);
      c.header("Cache-Control", "private, no-store");
      return c.json(
        {
          groups: groups.map((item) => ({
            ...item,
            members: members.filter((row) => row.groupId === item.id).map((row) => row.userId),
            mappings: mappings
              .filter((row) => row.groupId === item.id)
              .map(({ issuer, externalGroup }) => ({ issuer, externalGroup })),
          })),
          users,
        },
        200,
      );
    })
    .openapi(createGroup, async (c) => {
      const created = await db.transaction(async (tx) => {
        const [row] = await tx.insert(localGroup).values(c.req.valid("json")).onConflictDoNothing().returning();
        if (row)
          await writeAudit(tx, {
            actorId: c.get("user").id,
            action: "group.create",
            channel: "browser",
            outcome: "succeeded",
            objectId: row.key,
          });
        return row;
      });
      return created ? c.json({ id: created.id }, 201) : c.body(null, 409);
    })
    .openapi(changeGroup, async (c) => {
      const { id } = c.req.valid("param");
      const change = c.req.valid("json");
      const found = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(localGroup).where(eq(localGroup.id, id)).for("update");
        if (!row) return false;
        let action: AuditAction;
        let target: string;
        if ("name" in change) {
          if (row.name === change.name) return true;
          await tx.update(localGroup).set(change).where(eq(localGroup.id, id));
          action = "group.rename";
          target = change.name;
        } else if ("addUser" in change || "removeUser" in change) {
          const adding = "addUser" in change;
          const userId = adding ? change.addUser : change.removeUser;
          if (adding) {
            const [existing] = await tx
              .select({ id: member.id })
              .from(member)
              .where(and(eq(member.userId, userId), eq(member.organizationId, c.get("membership").organization.id)));
            if (!existing) return false;
          }
          const changed = adding
            ? await tx.insert(groupMember).values({ groupId: id, userId }).onConflictDoNothing().returning()
            : await tx
                .delete(groupMember)
                .where(and(eq(groupMember.groupId, id), eq(groupMember.userId, userId)))
                .returning();
          if (!changed.length) return true;
          action = adding ? "group.member.add" : "group.member.remove";
          target = userId;
        } else {
          const adding = "addMapping" in change;
          const { issuer, externalGroup } = adding
            ? { issuer: parseEnv(process.env).OIDC_ISSUER, externalGroup: change.addMapping }
            : change.removeMapping;
          const changed = adding
            ? await tx
                .insert(groupMapping)
                .values({ groupId: id, issuer, externalGroup })
                .onConflictDoNothing()
                .returning()
            : await tx
                .delete(groupMapping)
                .where(
                  and(
                    eq(groupMapping.groupId, id),
                    eq(groupMapping.issuer, issuer),
                    eq(groupMapping.externalGroup, externalGroup),
                  ),
                )
                .returning();
          if (!changed.length) return true;
          action = adding ? "group.mapping.add" : "group.mapping.remove";
          target = issuer + "/" + externalGroup;
        }
        await writeAudit(tx, {
          actorId: c.get("user").id,
          action,
          channel: "browser",
          outcome: "succeeded",
          objectId: row.key + "/" + target,
        });
        return true;
      });
      return found ? c.json({ id }, 200) : c.body(null, 404);
    });
}
