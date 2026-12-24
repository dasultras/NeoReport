import { $ } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { auditEvent, groupMember, localGroup, templateReview, user } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { eq } from "drizzle-orm";
import {
  commitProjectBranch,
  createProjectBranch,
  deleteProjectFile,
  projectBranchDir,
  writeProjectFile,
} from "./mcp-branch";
import { activeGroups } from "./template-access";
import { provisionMembership } from "./membership";
import type { AppEnv } from "./rbac";
import { submitProjectBranch, templateReviewRoutes } from "./template-reviews";
import { loadTemplateRepo, templateRepos, type TemplateRepo } from "./templates";

const url = new URL(parseEnv(process.env).DATABASE_URL);
const name = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const owner = createDatabase(url.href);
url.pathname = "/" + name;
const db = createDatabase(url.href);
const app = new OpenAPIHono<AppEnv>();
const path = "/api/v1/template-reviews";
const author = {
  id: "jan",
  name: "Jan",
  email: "jan@example.org",
  createdAt: new Date(),
  updatedAt: new Date(),
  emailVerified: true,
};
const groups = new Set(["editors"]);
const root = await mkdtemp(join(tmpdir(), "nr-templates-"));
const source = { id: "hr", name: "Personal", branch: "main" };
const from = "templates/one/letter";
const to = "templates/two/letter";
const before = { editors: ["edit"], lead: ["publish"] };
const after = { editors: ["edit", "publish"], lead: ["publish"], team: ["use", "publish"] };
let repo: TemplateRepo;
let editorId: string;

beforeAll(async () => {
  await owner.$client.query(`CREATE DATABASE ${name}`);
  await migrateDatabase(db);
  await Promise.all(
    (
      [
        ["jan", "editors"],
        ["mira", "lead"],
        ["sam", "team"],
      ] as const
    ).map(async ([id, key]) => {
      await db.insert(user).values({ ...author, id, email: id + "@example.org" });
      await provisionMembership(db, id);
      const [group] = await db.insert(localGroup).values({ key, name: key }).returning();
      await db.insert(groupMember).values({ groupId: group!.id, userId: id });
      if (id === author.id) editorId = group!.id;
    }),
  );
  const org = await db.query.organization.findFirst();
  app.use(async (c, next) => {
    const id = c.req.header("X-User")!;
    c.set("user", { ...author, id });
    c.set("membership", { role: id === "sam" ? "admin" : "member", organization: org! });
    const access = await activeGroups(db, id);
    access.include("lead", "dms");
    c.set("templateGroups", access);
    await next();
    c.header("X-Checked-Repositories", [...access.decisions.values()].map(({ repository }) => repository).join(","));
  });
  app.route("/", templateReviewRoutes(db));
  const seed = join(root, "seed");
  await $`git init --quiet -b main ${seed}`;
  await Bun.write(
    join(seed, from, "main.typ"),
    '#if json(bytes(sys.inputs.payload)).value != 42 { panic("wrong") }\n#rect(width: 1cm)',
  );
  await Bun.write(join(seed, from, "schema.json"), '{"x-template-id":"letter","title":"Brief","type":"object"}');
  await Bun.write(join(seed, from, "example.json"), '{"value":42}');
  await Bun.write(join(seed, "templates/one/access.json"), JSON.stringify({ grants: before }));
  await Bun.write(join(seed, from, "child/access.json"), JSON.stringify({ grants: after }));
  await Bun.write(join(seed, from, "child/main.typ"), "#rect(width: 1cm)");
  await Bun.write(join(seed, from, "child/schema.json"), '{"x-template-id":"nested","title":"Nested"}');
  await Bun.write(join(seed, "templates/two/access.json"), JSON.stringify({ grants: after }));
  await $`git -C ${seed} add .`;
  await $`git -C ${seed} -c user.name=Test -c user.email=test@example.test commit --quiet -m initial`;
});

beforeEach(async () => {
  const remote = join(root, crypto.randomUUID() + ".git");
  await $`git clone --quiet --bare ${join(root, "seed")} ${remote}`;
  repo = await loadTemplateRepo(
    { ...source, url: pathToFileURL(remote).href },
    root,
    new Set(["editors", "team", "lead"]),
  );
});

afterAll(async () => {
  templateRepos.delete(source.id);
  await rm(root, { recursive: true, force: true });
  await db.$client.end();
  await owner.$client.query(`DROP DATABASE IF EXISTS ${name}`);
  await owner.$client.end();
});

async function request(id: string, body?: object, preview?: string) {
  return app.request(path + (preview ? "/hr/" + preview + "/letter/preview" : body ? "/hr" : ""), {
    method: body ? "POST" : "GET",
    headers: { "X-User": id, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("names the template and place when a submitted schema would leak internal fields", async () => {
  const branch = "mcp/internal";
  await createProjectBranch(repo, author.id, branch);
  const schema = { "x-template-id": "letter", else: { properties: { note: { "x-internal": true } } } };
  await writeProjectFile(repo, author.id, branch, from + "/schema.json", JSON.stringify(schema));
  const { commitSha } = await commitProjectBranch(repo, groups, author.id, branch, "Internal", author, false);
  await expect(submitProjectBranch(db, repo, author.id, branch, commitSha)).rejects.toThrow(
    `Invalid ${from}/schema.json: x-internal is only supported in properties and items, not at #/else/properties/note`,
  );
});

test("only a clean committed branch can submit and access policy changes never reach review", async () => {
  const branch = "mcp/untrusted";
  const { baseCommitSha } = await createProjectBranch(repo, author.id, branch);
  const submit = (sha: string) => submitProjectBranch(db, repo, author.id, branch, sha);
  await expect(submit(baseCommitSha)).rejects.toThrow("Nothing to submit");
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  await expect(submit(baseCommitSha)).rejects.toThrow("Commit pending changes");
  const dir = await projectBranchDir(repo, author.id, branch);
  await Bun.write(join(dir, from, "access.json"), '{"grants":{}}');
  await $`git -C ${dir} add .`;
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --quiet -m policy`;
  await expect(submit((await $`git -C ${dir} rev-parse HEAD`.text()).trim())).rejects.toThrow();
  await $`git -C ${dir} rm -q ${from + "/access.json"}`;
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --quiet -m revert`;
  await expect(submit((await $`git -C ${dir} rev-parse HEAD`.text()).trim())).rejects.toThrow("Forbidden");
  expect(await (await request("mira")).json()).toEqual({ reviews: [] });
});

test("rejects malformed JSON committed outside MCP before opening a review", async () => {
  const branch = "mcp/broken";
  await createProjectBranch(repo, author.id, branch);
  const dir = await projectBranchDir(repo, author.id, branch);
  await Bun.write(join(dir, from, "example.json"), "{");
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --quiet -am invalid`;
  const sha = (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
  await expect(submitProjectBranch(db, repo, author.id, branch, sha)).rejects.toThrow();
});

test("reviews only the submitted commit, checks both sides of moves and requires independent current grants", async () => {
  const branch = "mcp/move";
  await createProjectBranch(repo, author.id, branch);
  const dir = await projectBranchDir(repo, author.id, branch);
  await Promise.all(
    ["main.typ", "schema.json", "example.json"].map(async (file) => {
      await writeProjectFile(repo, author.id, branch, to + "/" + file, await Bun.file(join(dir, from, file)).text());
      await deleteProjectFile(repo, author.id, branch, from + "/" + file);
    }),
  );
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "move", author, true);
  expect(await (await request("mira")).json()).toEqual({ reviews: [] });
  await expect(submitProjectBranch(db, repo, author.id, branch, repo.commitSha)).rejects.toThrow();
  expect(await submitProjectBranch(db, repo, author.id, branch, sha)).toEqual({ sha });
  await writeProjectFile(repo, author.id, branch, to + "/example.json", "{}");
  await commitProjectBranch(repo, groups, author.id, branch, "unreviewed", author, true);
  expect(await (await request("sam")).json()).toEqual({ reviews: [] });
  expect(await (await request("jan")).json()).toMatchObject({ reviews: [{ own: true }] });
  expect(await (await request("mira")).json()).toMatchObject({
    reviews: [
      {
        sha,
        own: false,
        stale: false,
        authorId: "jan",
        paths: expect.arrayContaining([from + "/main.typ", to + "/main.typ"]),
        templates: [{ id: "letter", path: to, previousPath: from, before, after }],
      },
    ],
  });
  expect((await request("sam", undefined, sha)).status).toBe(403);
  const pdf = await request("mira", undefined, sha);
  expect(pdf.status).toBe(200);
  expect(await pdf.text()).toStartWith("%PDF");
  expect((await request("jan", { publish: sha })).status).toBe(403);
  expect((await request("sam", { publish: sha })).status).toBe(403);
  expect((await request("mira", { publish: repo.commitSha })).status).toBe(409);
  await db.delete(groupMember).where(eq(groupMember.userId, "jan"));
  expect((await request("mira", { publish: sha })).status).toBe(403);
  await db.insert(groupMember).values({ groupId: editorId, userId: "jan" });
  expect((await request("mira", { publish: sha })).status).toBe(200);
  expect(templateRepos.get("hr")!.commitSha).toBe(sha);
  expect((await $`git ls-remote --heads ${repo.source.url} main`.text()).split("\t")[0]).toBe(sha);
  expect(await (await request("mira")).json()).toEqual({ reviews: [] });
  expect(await db.select().from(auditEvent)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ actorId: "jan", action: "template.submit", outcome: "succeeded" }),
      expect.objectContaining({ actorId: "sam", action: "template.publish", outcome: "failed" }),
      expect.objectContaining({ actorId: "mira", action: "template.publish", outcome: "succeeded" }),
    ]),
  );
}, 30000);

test("refuses publication when the publisher loses access after request authentication", async () => {
  const branch = "mcp/revoked";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "edit", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const publisher = await activeGroups(db, "mira");
  const suspended = new OpenAPIHono<AppEnv>();
  suspended.use(async (c, next) => {
    c.set("user", { ...author, id: "mira" });
    c.set("templateGroups", publisher);
    await next();
  });
  suspended.route("/", templateReviewRoutes(db));
  const removed = await db.delete(groupMember).where(eq(groupMember.userId, "mira")).returning();
  try {
    const response = await suspended.request(path + "/hr", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publish: sha }),
    });
    expect(response.status).toBe(403);
    expect((await $`git ls-remote --heads ${repo.source.url} main`.text()).split("\t")[0]).toBe(repo.commitSha);
  } finally {
    await db.insert(groupMember).values(removed);
    await request("jan", { discard: sha });
  }
});

test("distinguishes a successful push from a failed reload without recording a failed publication", async () => {
  const branch = "mcp/offline";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "offline", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const remote = fileURLToPath(repo.source.url);
  const hook = join(remote, "hooks/post-receive");
  await Bun.write(hook, '#!/bin/sh\nmv "$PWD" "$PWD.offline"\n');
  await chmod(hook, 0o755);
  const response = await request("mira", { publish: sha });
  expect((await $`git -C ${remote + ".offline"} rev-parse main`.text()).trim()).toBe(sha);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ sha });
  expect(templateRepos.has("hr")).toBe(false);
  const events = await db
    .select()
    .from(auditEvent)
    .where(eq(auditEvent.objectId, "hr/" + sha));
  expect(events.filter((event) => event.action === "template.publish").map((event) => event.outcome)).toEqual([
    "succeeded",
  ]);
});

test("settles an interrupted publication only when git has the exact commit and no remaining review ref", async () => {
  const branch = "mcp/interrupted";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "interrupted", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const dir = await projectBranchDir(repo, author.id, branch);
  await $`git -C ${dir} push --quiet ${repo.source.url} HEAD:main`;
  expect((await request("mira", { publish: sha })).status).toBe(409);
  await $`git -C ${dir} push --quiet ${repo.source.url} ${":refs/heads/neoreport/reviews/" + sha}`;
  expect((await request("mira", { publish: sha })).status).toBe(200);
  expect(templateRepos.get("hr")!.commitSha).toBe(sha);
  expect(await (await request("mira")).json()).toEqual({ reviews: [] });
  const events = await db
    .select()
    .from(auditEvent)
    .where(eq(auditEvent.objectId, "hr/" + sha));
  expect(
    events
      .filter((event) => event.outcome === "succeeded")
      .map((event) => event.action)
      .toSorted(),
  ).toEqual(["repo.sync", "template.submit"]);
});

test("refuses a stale target and discards the review without advancing it", async () => {
  const branch = "mcp/stale";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "edit", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const dir = await projectBranchDir(repo, author.id, branch);
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --allow-empty --quiet -m changed`;
  await $`git -C ${dir} push --quiet ${repo.source.url} HEAD:main`;
  expect((await request("mira", { publish: sha })).status).toBe(409);
  await loadTemplateRepo(repo.source, root, new Set(["editors", "team", "lead"]));
  expect(await (await request("mira")).json()).toMatchObject({ reviews: [{ sha, stale: true }] });
  expect((await request("mira", undefined, sha)).status).toBe(409);
  expect((await request("jan", { discard: sha })).status).toBe(200);
  expect(await $`git ls-remote --heads ${repo.source.url} 'refs/heads/neoreport/reviews/*'`.text()).toBe("");
});

test("refuses a replaced Git review ref for both preview and publication", async () => {
  const branch = "mcp/replaced";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", '{"value":43}');
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "edit", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const dir = await projectBranchDir(repo, author.id, branch);
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --allow-empty --quiet -m changed`;
  await $`git -C ${dir} push --quiet ${repo.source.url} ${"HEAD:refs/heads/neoreport/reviews/" + sha}`;
  expect((await request("mira", undefined, sha)).status).toBe(409);
  expect((await request("mira", { publish: sha })).status).toBe(409);
  expect((await request("mira", { discard: sha })).status).toBe(200);
  expect((await $`git ls-remote --heads ${repo.source.url} main`.text()).split("\t")[0]).toBe(repo.commitSha);
});

test("does not expose the parent template to a publisher of a nested template", async () => {
  const branch = "mcp/nested";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/child/main.typ", "#rect(width: 2cm)");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "nested", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const result = await (await request("sam")).json();
  expect(result).toMatchObject({ reviews: [{ templates: [{ id: "nested" }] }] });
  expect((await request("sam", undefined, sha)).status).toBe(403);
  expect((await request("jan", { discard: sha })).status).toBe(200);
});

test("shows the former grants of a deleted template without offering a preview", async () => {
  const branch = "mcp/delete";
  await createProjectBranch(repo, author.id, branch);
  await deleteProjectFile(repo, author.id, branch, from + "/main.typ");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "delete", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  expect(await (await request("mira")).json()).toMatchObject({
    reviews: [{ templates: [{ id: "letter", title: "Brief", path: from, previousPath: from, before, after: null }] }],
  });
  expect((await request("mira", undefined, sha)).status).toBe(403);
  expect((await request("jan", { discard: sha })).status).toBe(200);
});

test("skips unrelated repositories and hides submissions when a repository ID is reused", async () => {
  const branch = "mcp/related";
  await createProjectBranch(repo, author.id, branch);
  await writeProjectFile(repo, author.id, branch, from + "/example.json", "{}");
  const { commitSha: sha } = await commitProjectBranch(repo, groups, author.id, branch, "edit", author, false);
  await submitProjectBranch(db, repo, author.id, branch, sha);
  const [submitted] = await db.select().from(templateReview).where(eq(templateReview.sha, sha));
  await db.insert(templateReview).values({ ...submitted!, repository: "private" });
  templateRepos.set("private", { ...repo, source: { ...repo.source, id: "private" }, access: new Map() });
  try {
    const response = await request("mira");
    expect(await response.json()).toMatchObject({ reviews: [{ repository: "hr", sha }] });
    expect(response.headers.get("X-Checked-Repositories")).toBe("hr");
    templateRepos.set("hr", { ...repo, source: { ...repo.source, branch: "other" } });
    expect(await (await request("mira")).json()).toEqual({ reviews: [] });
    expect((await request("mira", { discard: sha })).status).toBe(409);
  } finally {
    templateRepos.delete("private");
    templateRepos.set("hr", repo);
    await db.delete(templateReview).where(eq(templateReview.repository, "private"));
    await request("jan", { discard: sha });
  }
});
