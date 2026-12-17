import { $ } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { actions, resolveAccess, rulePath } from "@neoreport/shared/access";
import type { AppDatabase } from "@neoreport/shared/db";
import { localGroup, templateReview, user } from "@neoreport/shared/db/schema";
import { templateSourceSchema } from "@neoreport/shared/env";
import { and, eq } from "drizzle-orm";
import { auditAccess, writeAudit } from "./admin-audit";
import { allowedPaths, projectBranchDir } from "./mcp-branch";
import type { AppEnv } from "./rbac";
import { activeGroups, permitted } from "./template-access";
import {
  discardReview,
  fetchReview,
  gitEnv,
  publishReview,
  reviewRef,
  reviewSha,
  loadTemplateRepo,
  render,
  scanTemplateRepo,
  sourceHash,
  templateRepos,
  validatePayload,
  type TemplateRepo,
} from "./templates";

const reviewPath = "/api/v1/template-reviews";
const repositoryId = templateSourceSchema.shape.id;
const grants = z.record(z.string(), z.array(z.enum(actions)));
const reviewSchema = z.object({
  repository: repositoryId,
  name: z.string(),
  base: reviewSha,
  sha: reviewSha,
  branch: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  own: z.boolean(),
  stale: z.boolean(),
  paths: z.array(z.string()),
  templates: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      path: z.string(),
      previousPath: z.string().nullable(),
      before: grants.nullable(),
      after: grants,
    }),
  ),
});

const listRoute = createRoute({
  method: "get",
  path: reviewPath,
  responses: {
    200: {
      description: "Pending template reviews",
      content: { "application/json": { schema: z.object({ reviews: z.array(reviewSchema) }) } },
    },
  },
});
const failures = {
  403: { description: "Insufficient template grants" },
  409: { description: "Review or repository changed" },
  502: { description: "Repository unavailable" },
};
const previewRoute = createRoute({
  method: "get",
  path: `${reviewPath}/{repository}/{sha}/{templateId}/preview`,
  request: { params: z.object({ repository: repositoryId, sha: reviewSha, templateId: z.string() }) },
  responses: {
    200: {
      description: "Reviewed template with example data",
      content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
    },
    422: { description: "Invalid template or example data" },
    ...failures,
  },
});
const changeRoute = createRoute({
  method: "post",
  path: `${reviewPath}/{repository}`,
  request: {
    params: z.object({ repository: repositoryId }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.union([z.strictObject({ publish: reviewSha }), z.strictObject({ discard: reviewSha })]),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Reviewed Git commit",
      content: { "application/json": { schema: z.object({ sha: reviewSha }) } },
    },
    ...failures,
  },
});

type Review = typeof templateReview.$inferSelect;
const key = (repository: string, sha: string) =>
  and(eq(templateReview.repository, repository), eq(templateReview.sha, sha));

function current(repo: TemplateRepo, review: Review) {
  return repo.commitSha === review.base && sourceHash(repo.source) === review.sourceHash;
}

function visible(repo: TemplateRepo, review: Review, actor: string, groups: ReadonlySet<string>) {
  return allowedPaths(repo, review.paths, groups, review.authorId === actor ? "edit" : "publish");
}

class InvalidSubmission extends Error {}

export async function submitProjectBranch(
  db: AppDatabase,
  repo: TemplateRepo,
  authorId: string,
  branch: string,
  sha: string,
): Promise<{ sha: string }> {
  const { source, commitSha: base } = repo;
  const repository = source.id;
  const actor = {
    actorId: authorId,
    action: "template.submit",
    channel: "mcp",
    objectId: repository + "/" + sha,
  } as const;
  const dir = await projectBranchDir(repo, authorId, branch);
  const groups = await activeGroups(db, authorId);
  const root = await mkdtemp(join(tmpdir(), "neoreport-submit-"));
  try {
    if (
      (await $`git -C ${dir} rev-parse HEAD`.text()).trim() !== sha ||
      (await $`git -C ${dir} status --porcelain`.text())
    ) {
      throw new InvalidSubmission("Commit pending changes and submit the current commitSha");
    }
    const work = join(root, "review");
    await $`git clone --quiet --single-branch --no-hardlinks --no-checkout -- ${dir} ${work}`.quiet();
    await $`git -C ${work} checkout --quiet --detach ${sha}`.quiet();
    const env = await gitEnv(source, root);
    const target = "refs/heads/" + source.branch;
    const remote = await $`git ls-remote --refs ${source.url} ${target}`.env(env).quiet().text();
    if (
      remote.split("\t")[0] !== base ||
      (await $`git -C ${work} merge-base --is-ancestor ${base} ${sha}`.quiet().nothrow()).exitCode !== 0
    ) {
      throw new InvalidSubmission("Start a new branch from the current published revision");
    }
    if ((await $`git -C ${work} diff --quiet ${base} ${sha}`.quiet().nothrow()).exitCode === 0)
      throw new InvalidSubmission("Nothing to submit");
    // INVARIANT: the target receives every commit, including changes reverted before submission
    const history = await $`git -C ${work} log --format= --raw -m --no-renames -z ${base + ".." + sha}`.text();
    const entries = history.split("\0").filter(Boolean);
    const paths = [...new Set(entries.filter((_, index) => index % 2 === 1))].toSorted();
    if (
      entries.some((entry, index) => index % 2 === 0 && !/^:\d{6} (?:100644|100755|000000) /.test(entry)) ||
      !allowedPaths(repo, paths, groups, "edit")
    )
      throw new InvalidSubmission("Forbidden");
    const candidate = await scanTemplateRepo(work, source);
    await Promise.all(
      paths
        .filter((path) => path.endsWith(".json") && candidate.files.has(path))
        .map((path) => Bun.file(join(work, path)).json()),
    );
    const affected = new Set<string>();
    const templatesByPath = new Map([...candidate.templates.values()].map((template) => [template.path, template]));
    for (const file of paths) {
      for (let folder = posix.dirname(file); folder !== "."; folder = posix.dirname(folder)) {
        if (templatesByPath.has(folder)) {
          affected.add(folder);
          break;
        }
        if (candidate.access.has(rulePath(folder))) break;
      }
    }
    const templates = [...affected].map((path) => {
      const { id, title } = templatesByPath.get(path)!;
      return { id, path, title };
    });
    await db.transaction(async (tx) => {
      await tx
        .insert(templateReview)
        .values({ repository, base, sha, authorId, branch, paths, templates, sourceHash: sourceHash(source) });
      if (templateRepos.get(repository) !== repo) throw new Error("Repository changed");
      await $`git -C ${work} push --quiet ${source.url} ${sha + ":" + reviewRef(sha)}`.env(env).quiet();
      await writeAudit(tx, { ...actor, outcome: "succeeded" });
    });
    return { sha };
  } catch (error) {
    await writeAudit(db, { ...actor, outcome: "failed" });
    if (error instanceof InvalidSubmission) throw error;
    throw new Error("Could not submit project branch", { cause: error });
  } finally {
    await rm(root, { recursive: true, force: true });
    await auditAccess(db, groups, authorId, "mcp");
  }
}

export function templateReviewRoutes(db: AppDatabase) {
  return new OpenAPIHono<AppEnv>()
    .openapi(listRoute, async (c) => {
      const actor = c.get("user").id;
      const groups = c.get("templateGroups");
      const rows = await db
        .select({ review: templateReview, authorName: user.name })
        .from(templateReview)
        .leftJoin(user, eq(user.id, templateReview.authorId));
      const reviews: z.infer<typeof reviewSchema>[] = [];
      for (const { review, authorName } of rows) {
        const { repository, sha, base, branch, authorId, paths } = review;
        const repo = templateRepos.get(repository);
        if (!repo || !visible(repo, review, actor, groups)) continue;
        const stale = !current(repo, review);
        reviews.push({
          repository,
          name: repo.source.name,
          sha,
          base,
          branch,
          authorId,
          authorName: authorName ?? authorId,
          paths,
          own: authorId === actor,
          stale,
          templates: stale
            ? []
            : review.templates.map((template) => {
                const previousPath = repo.templates.get(template.id)?.path ?? null;
                return {
                  ...template,
                  previousPath,
                  before: previousPath ? resolveAccess(repo.access, previousPath).grants : null,
                  after: resolveAccess(repo.access, template.path).grants,
                };
              }),
        });
      }
      c.header("Cache-Control", "private, no-store");
      return c.json({ reviews }, 200);
    })
    .openapi(previewRoute, async (c) => {
      const { repository, sha, templateId } = c.req.valid("param");
      const actorId = c.get("user").id;
      const groups = c.get("templateGroups");
      const [review] = await db.select().from(templateReview).where(key(repository, sha));
      const repo = templateRepos.get(repository);
      const root = await mkdtemp(join(tmpdir(), "neoreport-review-"));
      let outcome: "failed" | "succeeded" = "failed";
      try {
        if (!repo || !review || !current(repo, review)) return c.body(null, 409);
        if (!visible(repo, review, actorId, groups) || !review.templates.some((t) => t.id === templateId))
          return c.body(null, 403);
        const work = await fetchReview(repo, sha, root, await gitEnv(repo.source, root));
        if (!work) return c.body(null, 409);
        await $`git -C ${work} checkout --quiet --detach ${sha}`.quiet();
        const draft = await scanTemplateRepo(work, repo.source);
        const template = draft.templates.get(templateId);
        if (!template || !permitted(repo, template.path, groups, actorId === review.authorId ? "edit" : "publish"))
          return c.body(null, 403);
        const example = Bun.file(join(work, template.path, "example.json"));
        const data = (await example.exists()) ? await example.json() : {};
        if (validatePayload(template, data, draft.validator).length) return c.body(null, 422);
        const pdf = await render(draft, template, data);
        outcome = "succeeded";
        return c.body(pdf, 200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": "inline",
          "Cache-Control": "private, no-store",
        });
      } catch {
        return c.body(null, 422);
      } finally {
        await rm(root, { recursive: true, force: true });
        await writeAudit(db, {
          actorId,
          channel: c.get("dvelopHeaders") ? "develop" : "browser",
          action: "template.preview",
          objectId: repository + "/" + sha,
          outcome,
        });
      }
    })
    .openapi(changeRoute, async (c) => {
      const { repository } = c.req.valid("param");
      const input = c.req.valid("json");
      const publish = "publish" in input;
      const sha = publish ? input.publish : input.discard;
      const actorId = c.get("user").id;
      const event = {
        actorId,
        channel: c.get("dvelopHeaders") ? "develop" : "browser",
        action: publish ? "template.publish" : "template.discard",
        objectId: repository + "/" + sha,
      } as const;
      const repo = templateRepos.get(repository);
      const root = await mkdtemp(join(tmpdir(), "neoreport-publish-"));
      const filter = key(repository, sha);
      try {
        const result = await db.transaction(async (tx) => {
          const [review] = await tx.select().from(templateReview).where(filter).for("update");
          if (!review || !repo) return 409;
          if (!visible(repo, review, actorId, c.get("templateGroups"))) return 403;
          const { source } = repo;
          if (publish) {
            if (actorId === review.authorId) return 403;
            if (!current(repo, review)) return 409;
            const env = await gitEnv(source, root);
            const work = await fetchReview(repo, sha, root, env);
            if (!work) return 409;
            const author = await activeGroups(tx, review.authorId);
            const allowed = allowedPaths(repo, review.paths, author, "edit");
            await auditAccess(tx, author, review.authorId, event.channel);
            if (!allowed) return 403;
            if (!(await publishReview(repo, sha, work, env))) return 409;
          } else if (review.sourceHash === sourceHash(source)) await discardReview(repo, sha, root);
          await tx.delete(templateReview).where(filter);
          await writeAudit(tx, { ...event, outcome: "succeeded" });
          return 200;
        });
        if (result !== 200) {
          await writeAudit(db, { ...event, outcome: "failed" });
          return c.body(null, result);
        }
        if (publish && repo) {
          const groups = await db.select({ key: localGroup.key }).from(localGroup);
          await loadTemplateRepo(repo.source, dirname(dirname(repo.dir)), new Set(groups.map((g) => g.key)));
        }
        return c.json({ sha }, 200);
      } catch {
        await writeAudit(db, { ...event, outcome: "failed" });
        return c.body(null, 502);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
}
