import { $ } from "bun";
import { dirname, join } from "node:path";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import {
  accessReview,
  account,
  dmsIdentity,
  dmsLogin,
  dmsGroupMapping,
  groupMapping,
  groupMember,
  localGroup,
  member,
  user,
} from "@neoreport/shared/db/schema";
import { templateSourceSchema } from "@neoreport/shared/env";
import { and, eq, sql } from "drizzle-orm";
import { writeAudit, type AuditAction } from "./admin-audit";
import { type AppEnv, requireAdmin, requireAction } from "./rbac";
import { actions, rulePath } from "@neoreport/shared/access";
import { accessFolders, gitEnv, loadTemplateRepo, templateRepos } from "./templates";
import { dmsOrigin, dmsMappings, loginPolicy } from "./dms-access";
import { oidcProvider } from "./oidc-provider";
import { externalMemberships } from "./oidc-groups";
import { groupKey, validRule } from "./template-access";

const groupPath = "/api/v1/admin/groups";
const groupManager = { middleware: requireAction("groups") };
const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("\0"));
const groupSchema = z.strictObject({ key: z.string().regex(groupKey), name });
const mapping = z.object({ issuer: z.string(), externalGroup: name });
const dmsGroups = z.union([z.literal("all"), z.array(name).max(500)]);
const update = z.union([
  z.strictObject({ origin: z.string(), dmsGroups }),
  z.strictObject({ name }),
  z.strictObject({ addUser: z.string().min(1) }),
  z.strictObject({ removeUser: z.string().min(1) }),
  z.strictObject({ addMapping: name }),
  z.strictObject({ removeMapping: mapping }),
]);
const grantsSchema = z.record(z.string().regex(groupKey), z.array(z.enum(actions))).nullable();
const changesSchema = z.array(z.strictObject({ path: z.string(), grants: grantsSchema })).min(1);
const hash = z.string().regex(/^[a-f0-9]{40}$/);
const reviewRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/access/{repository}",
  middleware: requireAction("repositories"),
  request: {
    params: z.object({ repository: templateSourceSchema.shape.id }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.union([
            z.strictObject({ base: hash, changes: changesSchema }),
            z.strictObject({ publish: hash }),
            z.strictObject({ discard: hash }),
          ]),
        },
      },
    },
  },
  responses: {
    200: { description: "Reviewed Git commit", content: { "application/json": { schema: z.object({ sha: hash }) } } },
    400: { description: "Invalid access change" },
    403: { description: "Independent administrator required" },
    409: { description: "Review or repository changed" },
    502: { description: "Repository unavailable" },
  },
});
const groupResult = {
  description: "Local group ID",
  content: { "application/json": { schema: z.object({ id: z.uuid() }) } },
};
const listRoute = createRoute({
  method: "get",
  path: groupPath,
  middleware: requireAction("groups", "repositories"),
  responses: {
    200: {
      description: "Local groups and users",
      content: {
        "application/json": {
          schema: z.object({
            oidcIssuer: z.string(),
            identities: z
              .array(z.object({ id: z.string(), name: z.string(), email: z.string(), userId: z.string().nullable() }))
              .optional(),
            dms: z.object({ origin: z.string(), requireOidc: z.boolean(), locked: z.boolean() }).optional(),
            repositories: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                commitSha: z.string(),
                review: z
                  .object({
                    sha: hash,
                    base: hash,
                    changes: changesSchema,
                    authorId: z.string(),
                    own: z.boolean(),
                    stale: z.boolean(),
                  })
                  .optional(),
                folders: z.array(
                  z.object({
                    path: z.string(),
                    grants: grantsSchema,
                    template: z.object({ id: z.string(), title: z.string() }).optional(),
                  }),
                ),
              }),
            ),
            groups: z.array(
              groupSchema.extend({
                external: z.array(mapping.extend({ userId: z.string(), expiresAt: z.string() })),
                id: z.uuid(),
                members: z.array(z.string()),
                mappings: z.array(mapping),
                dmsGroups: dmsGroups.optional(),
              }),
            ),
            users: z.array(z.object({ id: z.string(), name: z.string(), email: z.string() })),
          }),
        },
      },
    },
    403: { description: "Forbidden" },
  },
});
const changeLogin = createRoute({
  method: "post",
  path: "/api/v1/admin/dms-login",
  middleware: requireAdmin,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ origin: z.string(), requireOidc: z.boolean() }) } },
    },
  },
  responses: {
    204: { description: "Login policy updated" },
    403: { description: "Forbidden" },
    409: { description: "DMS connection changed or provisioned" },
  },
});
const createGroup = createRoute({
  method: "post",
  path: groupPath,
  ...groupManager,
  request: { body: { required: true, content: { "application/json": { schema: groupSchema } } } },
  responses: { 201: groupResult, 409: { description: "Duplicate group key" }, 403: { description: "Forbidden" } },
});
const changeGroup = createRoute({
  method: "post",
  path: `${groupPath}/{id}`,
  ...groupManager,
  request: {
    params: z.object({ id: z.uuid() }),
    body: { required: true, content: { "application/json": { schema: update } } },
  },
  responses: { 200: groupResult, 404: { description: "Group or user not found" }, 403: { description: "Forbidden" } },
});

function sourceHash(source: { url: string; branch: string }) {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify([source.url, source.branch])).digest("hex");
}

export function adminGroupRoutes(db: AppDatabase) {
  return new OpenAPIHono<AppEnv>()
    .openapi(listRoute, async (c) => {
      const [groups, users, members, mappings, reviews, external, dms, sources, identities] = await Promise.all([
        db.select().from(localGroup).orderBy(localGroup.name),
        db
          .select({ id: user.id, name: user.name, email: sql<string>`coalesce(${dmsIdentity.email},${user.email})` })
          .from(user)
          .leftJoin(dmsIdentity, eq(dmsIdentity.localUserId, user.id))
          .innerJoin(member, eq(member.userId, user.id))
          .where(eq(member.organizationId, c.get("membership").organization.id))
          .orderBy(user.name),
        db.select().from(groupMember),
        db.select().from(groupMapping),
        db.select().from(accessReview),
        externalMemberships(db),
        loginPolicy(db),
        dmsMappings(db),
        dmsOrigin && c.get("membership").role === "admin"
          ? db
              .select({
                id: dmsIdentity.subject,
                name: dmsIdentity.name,
                email: dmsIdentity.email,
                userId: account.userId,
              })
              .from(dmsIdentity)
              .leftJoin(account, eq(account.id, dmsIdentity.id))
              .where(eq(dmsIdentity.origin, dmsOrigin))
              .orderBy(dmsIdentity.name)
          : undefined,
      ]);
      c.header("Cache-Control", "private, no-store");
      return c.json(
        {
          oidcIssuer: (await oidcProvider(db)).issuer,
          identities,
          dms,
          repositories: [...templateRepos.values()].map((repo) => {
            const review = reviews.find((item) => item.repository === repo.source.id);
            return {
              id: repo.source.id,
              name: repo.source.name,
              commitSha: repo.commitSha,
              folders: accessFolders(repo),
              review: review
                ? {
                    sha: review.sha,
                    base: review.base,
                    authorId: review.authorId,
                    changes: review.changes,
                    own: review.authorId === c.get("user").id,
                    stale: review.base !== repo.commitSha || review.sourceHash !== sourceHash(repo.source),
                  }
                : undefined,
            };
          }),
          groups: groups.map((item) => ({
            ...item,
            dmsGroups: sources.find((source) => source.id === item.id)?.groups,
            external: external
              .filter((row) => row.groupId === item.id)
              .map(({ issuer, externalGroup, userId, expiresAt }) => ({
                issuer,
                externalGroup,
                userId,
                expiresAt: expiresAt.toISOString(),
              })),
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
    .openapi(reviewRoute, async (c) => {
      const { repository } = c.req.valid("param");
      const input = c.req.valid("json");
      const actor = c.get("user");
      const [action, attempted]: [AuditAction, string] =
        "publish" in input
          ? ["access.publish", input.publish]
          : "discard" in input
            ? ["access.discard", input.discard]
            : ["access.submit", input.base];
      const event = (outcome: "succeeded" | "failed", sha: string) =>
        ({
          actorId: actor.id,
          action,
          channel: c.get("dvelopHeaders") ? "develop" : "browser",
          outcome,
          objectId: repository + "/" + sha,
        }) as const;
      const repo = templateRepos.get(repository);
      if (!repo) {
        await writeAudit(db, event("failed", attempted));
        return c.body(null, 409);
      }
      const groups = new Set((await db.select({ key: localGroup.key }).from(localGroup)).map((g) => g.key));
      const { source, commitSha: base } = repo;
      const key = eq(accessReview.repository, repository);
      const dir = await mkdtemp(join(tmpdir(), "neoreport-access-"));
      try {
        const result = await db.transaction(async (tx) => {
          const [current] = await tx.select().from(accessReview).where(key).for("update");
          if ("discard" in input) {
            if (current?.sha !== input.discard) return 409;
            if (current.sourceHash === sourceHash(source)) {
              const ref = "refs/heads/neoreport/reviews/" + current.sha;
              const env = await gitEnv(source, dir);
              const remote = await $`git ls-remote --refs ${source.url} ${ref}`.env(env).quiet().text();
              if (remote.split("\t")[0] === current.sha)
                await $`git -C ${repo.dir} push --quiet ${source.url} ${":" + ref}`.env(env).quiet();
            }
            await tx.delete(accessReview).where(key);
            await writeAudit(tx, event("succeeded", current.sha));
            return current.sha;
          }
          if ("publish" in input) {
            if (
              !current ||
              current.sha !== input.publish ||
              current.base !== base ||
              current.sourceHash !== sourceHash(source)
            )
              return 409;
            if (current.authorId === actor.id) return 403;
          } else if (current || input.base !== base) return 409;
          const changes = "changes" in input ? input.changes : current!.changes;
          const paths = new Set(accessFolders(repo).map((folder) => folder.path));
          for (const { path, grants } of changes) {
            if (!paths.delete(path) || path.split("/").some((part) => part.startsWith("."))) return 400;
            if (
              grants === null
                ? !repo.access.has(rulePath(path))
                : !validRule({ grants }) || Object.keys(grants).some((group) => !groups.has(group))
            )
              return 400;
          }
          const env = await gitEnv(source, dir);
          const target = "refs/heads/" + source.branch;
          const remote = await $`git ls-remote --exit-code --refs ${source.url} ${target}`.env(env).quiet().text();
          if (remote.split("\t")[0] !== base || templateRepos.get(repository) !== repo) return 409;
          const work = join(dir, "review");
          await $`git clone --quiet --no-hardlinks -- ${repo.dir} ${work}`.quiet();
          if ("publish" in input) {
            const ref = "refs/heads/neoreport/reviews/" + input.publish;
            await $`git -C ${work} fetch --quiet --no-tags ${source.url} ${ref}`.env(env).quiet();
            if ((await $`git -C ${work} rev-parse FETCH_HEAD`.text()).trim() !== input.publish) return 409;
            if (templateRepos.get(repository) !== repo) return 409;
            await $`git -C ${work} push --quiet --atomic ${source.url} ${input.publish + ":" + target} ${":" + ref}`
              .env(env)
              .quiet();
            await tx.delete(accessReview).where(key);
            await writeAudit(tx, event("succeeded", input.publish));
            return input.publish;
          }
          await Promise.all(
            changes.map(async ({ path, grants }) => {
              const file = join(work, rulePath(path));
              if (grants === null) await unlink(file);
              else await Bun.write(file, JSON.stringify({ grants }, null, 2) + "\n");
            }),
          );
          const files = changes.map((change) => rulePath(change.path));
          await $`git --literal-pathspecs -C ${work} add -f -- ${files}`.quiet();
          if ((await $`git -C ${work} diff --cached --quiet`.quiet().nothrow()).exitCode === 0) return 400;
          await $`git -C ${work} -c user.name=${actor.name} -c user.email=${actor.email} commit --quiet -m ${"chore(access): update template grants"}`.quiet();
          const sha = (await $`git -C ${work} rev-parse HEAD`.text()).trim();
          const diff = (await $`git -C ${work} diff --name-only -z ${base} ${sha}`.text()).split("\0").filter(Boolean);
          if (diff.some((file) => !files.includes(file))) return 400;
          const verified = await Promise.all(
            changes.map(async ({ path, grants }) => {
              const blob = await $`git -C ${work} show ${sha + ":" + rulePath(path)}`.quiet().nothrow();
              return grants === null
                ? blob.exitCode !== 0
                : blob.exitCode === 0 && blob.text() === JSON.stringify({ grants }, null, 2) + "\n";
            }),
          );
          if (verified.includes(false)) return 400;
          const [created] = await tx
            .insert(accessReview)
            .values({ repository, sha, base, sourceHash: sourceHash(source), authorId: actor.id, changes })
            .onConflictDoNothing()
            .returning();
          if (!created) return 409;
          await $`git -C ${work} push --quiet ${source.url} ${sha + ":refs/heads/neoreport/reviews/" + sha}`
            .env(env)
            .quiet();
          await writeAudit(tx, event("succeeded", sha));
          return sha;
        });
        if (typeof result === "number") {
          await writeAudit(db, event("failed", attempted));
          return c.body(null, result);
        }
        if ("publish" in input) await loadTemplateRepo(source, dirname(dirname(repo.dir)), groups);
        return c.json({ sha: result }, 200);
      } catch {
        return c.body(null, 502);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    })
    .openapi(changeLogin, async (c) => {
      const current = await loginPolicy(db);
      const { origin, requireOidc } = c.req.valid("json");
      if (!current || current.locked || current.origin !== origin) return c.body(null, 409);
      await db.transaction(async (tx) => {
        await tx
          .insert(dmsLogin)
          .values({ origin, requireOidc })
          .onConflictDoUpdate({ target: dmsLogin.origin, set: { requireOidc } });
        await writeAudit(tx, {
          actorId: c.get("user").id,
          action: "dms.login",
          channel: "browser",
          outcome: "succeeded",
          objectId: origin + (requireOidc ? "/oidc" : "/dms"),
        });
      });
      return c.body(null, 204);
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
        if ("dmsGroups" in change) {
          if (change.origin !== dmsOrigin) return false;
          const groups = change.dmsGroups === "all" ? "all" : [...new Set(change.dmsGroups)];
          if (groups.length) {
            await tx
              .insert(dmsGroupMapping)
              .values({ origin: dmsOrigin, groupId: id, groups })
              .onConflictDoUpdate({ target: [dmsGroupMapping.origin, dmsGroupMapping.groupId], set: { groups } });
          } else {
            await tx
              .delete(dmsGroupMapping)
              .where(and(eq(dmsGroupMapping.origin, dmsOrigin), eq(dmsGroupMapping.groupId, id)));
          }
          action = "group.dms";
          target = dmsOrigin + "/" + JSON.stringify(groups);
        } else if ("name" in change) {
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
            ? { issuer: (await oidcProvider(tx)).issuer, externalGroup: change.addMapping }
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
