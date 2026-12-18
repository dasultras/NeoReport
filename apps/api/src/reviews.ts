import { $ } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { rulePath } from "@neoreport/shared/access";
import type { AppDatabase } from "@neoreport/shared/db";
import { accessReview, templateReview } from "@neoreport/shared/db/schema";
import { and, eq } from "drizzle-orm";
import { auditAccess, writeAudit } from "./admin-audit";
import { allowedPaths } from "./mcp-branch";
import type { AppEnv } from "./rbac";
import { activeGroups, localGroupKeys, validRule } from "./template-access";
import {
  accessFolders,
  discardReview,
  fetchReview,
  gitEnv,
  loadTemplateRepo,
  reviewRef,
  reviewSha,
  sourceHash,
  templateRepos,
  type TemplateRepo,
} from "./templates";

const content = { "application/json": { schema: z.object({ sha: reviewSha }) } };
export const reviewResponses = {
  200: { description: "Reviewed Git commit", content },
  202: { description: "Published in Git, local synchronization pending", content },
};

export function validChanges(
  repo: TemplateRepo,
  changes: typeof accessReview.$inferSelect.changes,
  groups: ReadonlySet<string>,
) {
  const paths = new Set(accessFolders(repo).map((folder) => folder.path));
  return changes.every(({ path, grants }) => {
    if (!paths.delete(path) || path.split("/").some((part) => part.startsWith("."))) return false;
    if (grants === null) return repo.access.has(rulePath(path));
    return validRule({ grants }) && Object.keys(grants).every((group) => groups.has(group));
  });
}

async function remoteState(repo: TemplateRepo, sha: string, env: Awaited<ReturnType<typeof gitEnv>>) {
  const target = "refs/heads/" + repo.source.branch;
  const ref = reviewRef(sha);
  const remote = await $`git ls-remote --refs ${repo.source.url} ${target} ${ref}`.env(env).quiet().text();
  const lines = remote.trim().split("\n");
  if (lines.includes(sha + "\t" + target) && !lines.some((line) => line.endsWith("\t" + ref))) return "published";
  return lines.includes(repo.commitSha + "\t" + target) && lines.includes(sha + "\t" + ref) ? "ready" : "conflict";
}

export async function reconcilePublished(db: AppDatabase, repo: TemplateRepo) {
  const { source, commitSha } = repo;
  await Promise.all(
    [accessReview, templateReview].map(async (table) => {
      const key = and(
        eq(table.repository, source.id),
        eq(table.sourceHash, sourceHash(source)),
        eq(table.sha, commitSha),
      );
      const [review] = await db.select({ sha: table.sha }).from(table).where(key);
      if (!review) return;
      const env = await gitEnv(source, dirname(repo.dir));
      if ((await remoteState(repo, commitSha, env)) !== "published") return;
      await db.transaction(async (tx) => {
        const deleted = await tx.delete(table).where(key).returning({ sha: table.sha });
        if (deleted.length)
          await writeAudit(tx, {
            actorId: null,
            channel: "system",
            action: "repo.sync",
            outcome: "succeeded",
            objectId: source.id + "/" + commitSha,
          });
      });
    }),
  );
}

export async function decideReview(
  db: AppDatabase,
  c: Context<AppEnv>,
  kind: "template" | "access",
  repository: string,
  input: { publish: string } | { discard: string },
) {
  const publish = "publish" in input;
  const sha = publish ? input.publish : input.discard;
  const actorId = c.get("user").id;
  const channel = c.get("dvelopHeaders") ? "develop" : "browser";
  const event = {
    actorId,
    channel,
    action: `${kind}.${publish ? "publish" : "discard"}`,
    objectId: repository + "/" + sha,
  } as const;
  const repo = templateRepos.get(repository);
  const table = kind === "template" ? templateReview : accessReview;
  const key = and(eq(table.repository, repository), eq(table.sha, sha));
  const dir = await mkdtemp(join(tmpdir(), "neoreport-review-"));
  let publication: { groups: Set<string>; action: typeof event.action | "repo.sync" } | undefined;
  let pending = false;
  const finish = async (tx: Pick<AppDatabase, "delete" | "insert">) => {
    const deleted = await tx.delete(table).where(key).returning({ sha: table.sha });
    if (deleted.length)
      await writeAudit(tx, {
        ...event,
        action: publication?.action ?? event.action,
        outcome: "succeeded",
      });
  };
  try {
    const error = await db.transaction(async (tx) => {
      if (!repo) return 409;
      const [review] =
        kind === "template"
          ? await tx.select().from(templateReview).where(key).for("update")
          : await tx.select().from(accessReview).where(key).for("update");
      if (!review) return 409;
      const { source, commitSha } = repo;
      const sameSource = review.sourceHash === sourceHash(source);
      if (!sameSource && (publish || kind === "template")) return 409;
      const own = actorId === review.authorId;
      if (publish && own) return 403;
      if ("paths" in review && !allowedPaths(repo, review.paths, c.get("templateGroups"), own ? "edit" : "publish"))
        return 403;
      if (!publish) {
        if (sameSource) await discardReview(repo, sha, dir);
        await finish(tx);
        return;
      }

      const groups = await localGroupKeys(tx);
      const env = await gitEnv(source, dir);
      const state = await remoteState(repo, sha, env);
      if (state === "published") {
        publication = { groups, action: "repo.sync" };
        await finish(tx);
        return;
      }
      if (state !== "ready" || review.base !== commitSha) return 409;
      if ("changes" in review && !validChanges(repo, review.changes, groups)) return 400;
      const work = await fetchReview(repo, sha, dir, env);
      if (!work) return 409;
      if ("paths" in review) {
        const author = await activeGroups(tx, review.authorId, { lock: true });
        const publisher = await activeGroups(tx, actorId, { lock: true });
        const canEdit = allowedPaths(repo, review.paths, author, "edit");
        const canPublish = allowedPaths(repo, review.paths, publisher, "publish");
        await auditAccess(tx, author, review.authorId, channel);
        await auditAccess(tx, publisher, actorId, channel);
        if (!canEdit || !canPublish) return 403;
      }
      if (templateRepos.get(repository) !== repo) return 409;
      const target = "refs/heads/" + source.branch;
      const ref = reviewRef(sha);
      // INVARIANT: both refs must still match at the instant Git updates them.
      const pushed =
        await $`git -C ${work} push --quiet --atomic --force-with-lease=${target + ":" + commitSha} --force-with-lease=${ref + ":" + sha} ${source.url} ${sha + ":" + target} ${":" + ref}`
          .env(env)
          .quiet()
          .nothrow();
      if (pushed.exitCode !== 0 && (await remoteState(repo, sha, env)) !== "published") return 409;
      publication = { groups, action: event.action };
      await finish(tx);
    });
    if (error) {
      await writeAudit(db, { ...event, outcome: "failed" });
      return c.body(null, error);
    }
  } catch {
    if (!publication) {
      await writeAudit(db, { ...event, outcome: "failed" });
      return c.body(null, 502);
    }
    try {
      await db.transaction(finish);
    } catch {
      pending = true;
      console.error("Could not finalize published review", event.objectId);
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() =>
      console.error("Could not remove review directory", dir),
    );
  }
  if (publication && repo && templateRepos.get(repository) === repo) {
    try {
      await loadTemplateRepo(repo.source, dirname(dirname(repo.dir)), publication.groups);
    } catch {
      pending = true;
    }
  }
  return c.json({ sha }, pending ? 202 : 200);
}
