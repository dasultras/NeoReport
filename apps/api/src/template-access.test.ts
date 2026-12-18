import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { render, loadTemplateRepo, templateRepos, scanTemplateRepo } from "./templates";
import { resolveAccess } from "@neoreport/shared/access";
import { validateGroups, hasGrant, permitted, AccessGroups } from "./template-access";

const source = { id: "test", name: "Test", branch: "main", url: "file:///test" };
const dirs: string[] = [];
async function fixture(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "neoreport-access-"));
  dirs.push(dir);
  await $`git init --quiet ${dir}`;
  await Promise.all(Object.entries(files).map(([path, content]) => Bun.write(join(dir, path), content)));
  await $`git -C ${dir} add .`;
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --allow-empty -qm fixture`;
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const root = JSON.stringify({ grants: { leadership: ["use", "publish"], service: ["edit"] } });

test("inherits only the nearest rule and keeps independent actions and their sources", async () => {
  const dir = await fixture({
    "access.json": root,
    "templates/hr/access.json": '{"grants":{"service":["use"]}}',
    "templates/hr/private/access.json": '{"grants":{}}',
    "templates/hr/contracts/new/schema.json": '{"x-template-id":"contract"}',
    "templates/hr/contracts/new/main.typ": "Contract",
  });
  const repo = await scanTemplateRepo(dir, source);
  const groups = new Set(["service", "leadership"]);
  validateGroups(repo.access, groups);
  expect(resolveAccess(repo.access, repo.templates.get("contract")!.path, groups)).toEqual({
    path: "templates/hr/access.json",
    grants: { service: ["use"] },
  });
  expect(resolveAccess(repo.access, "templates/hr/private/pay", groups)).toEqual({
    path: "templates/hr/private/access.json",
    grants: {},
  });
  expect(resolveAccess(repo.access, "templates/hr2", groups)).toEqual({
    path: "access.json",
    grants: { leadership: ["use", "publish"], service: ["edit"] },
  });
  expect(resolveAccess(repo.access, "templates/hr", new Set(["leadership"])).grants).toEqual({});
  expect(() => validateGroups(repo.access, new Set(["service"]))).toThrow("leadership");
  expect(repo.files.has("access.json")).toBe(false);
  expect(repo.files.has("templates/hr/access.json")).toBe(false);
});

test("does not inherit across repositories or give a system role implicit access", async () => {
  const a = await scanTemplateRepo(await fixture({ "access.json": root }), source);
  const b = await scanTemplateRepo(await fixture({}), source);
  expect(resolveAccess(a.access, "templates/hr", new Set(["system-admin"])).grants).toEqual({});
  expect(resolveAccess(b.access, "templates/hr", new Set(["leadership"]))).toEqual({ path: null, grants: {} });
});

test.each([
  "{",
  "null",
  "[]",
  "{}",
  '{"groups":["hr"]}',
  '{"grants":{},"allow":true}',
  '{"grants":{"*":["use"]}}',
  '{"grants":{"hr":["use","use"]}}',
  '{"grants":{"hr":["admin"]}}',
  '{"grants":{"hr":"edit"}}',
  '{"grants":{"__proto__":["use"]}}',
])("rejects a malformed override instead of falling back to root: %s", async (bad) => {
  const dir = await fixture({ "access.json": root, "templates/hr/access.json": bad });
  await expect(scanTemplateRepo(dir, source)).rejects.toThrow("templates/hr/access.json");
});

test.each(["access.json", "templates/hr/logo.svg"])("rejects links at %s before indexing files", async (path) => {
  const dir = await fixture({ "other.json": root, "templates/hr/example.json": "{}" });
  await symlink("other.json", join(dir, path));
  await $`git -C ${dir} add ${path}`;
  await expect(scanTemplateRepo(dir, source)).rejects.toThrow(path);
});

test("keeps duplicate template IDs separate and suspends only the invalid repository on sync", async () => {
  const sources = await Promise.all(
    ["personal", "finance"].map(async (id) => {
      const url = await fixture({
        "access.json": root,
        "templates/forms/main.typ": "Form",
        "templates/forms/schema.json": JSON.stringify({ "x-template-id": "form", title: id }),
      });
      const branch = (await $`git -C ${url} branch --show-current`.text()).trim();
      return { id, name: id, branch, url };
    }),
  );
  const base = await fixture({});
  const [hr, finance] = await Promise.all(
    sources.map((item) => loadTemplateRepo(item, base, new Set(["leadership", "service"]))),
  );
  expect(hr!.dir).not.toBe(finance!.dir);
  expect(templateRepos.get("personal")!.templates.get("form")!.title).toBe("personal");
  expect(templateRepos.get("finance")!.templates.get("form")!.title).toBe("finance");
  const personal = sources[0]!;
  await Bun.write(join(personal.url, "access.json"), "{");
  await $`git -C ${personal.url} -c user.name=Test -c user.email=test@example.test commit -qam invalid`;
  await expect(loadTemplateRepo(personal, base)).rejects.toThrow("access.json");
  expect(templateRepos.has("personal")).toBe(false);
  expect(templateRepos.get("finance")).toBe(finance);
});

test.each(["/templates/other/main.typ", "/templates/contract/private/salary.txt", "/access.json"])(
  "isolates %s from published Typst code",
  async (path) => {
    const dir = await fixture({
      "access.json": root,
      "templates/contract/main.typ": `#panic(read("${path}"))`,
      "templates/contract/schema.json": '{"x-template-id":"contract"}',
      "templates/contract/private/access.json": '{"grants":{}}',
      "templates/contract/private/salary.txt": "Private",
      "templates/other/main.typ": "Private",
      "templates/other/schema.json": '{"x-template-id":"other"}',
    });
    const repo = await scanTemplateRepo(dir, source);
    await expect(render(repo, repo.templates.get("contract")!, {})).rejects.toThrow("file not found");
  },
);

test("keeps DMS-only grants out of editing and publication even for a group with both actions", async () => {
  const repo = await scanTemplateRepo(await fixture({ "access.json": root }), source);
  const groups = new AccessGroups();
  groups.include("leadership", "dms");
  expect(permitted(repo, "templates/hr", groups, "use")).toBe(true);
  expect(permitted(repo, "templates/hr", groups, "publish")).toBe(false);
  expect(hasGrant(repo, groups, "publish")).toBe(false);
  groups.include("leadership", "manual");
  expect(hasGrant(repo, groups, "publish")).toBe(true);
  expect(permitted(repo, "templates/hr", groups, "publish")).toBe(true);
  expect([...groups.decisions.values()]).toMatchObject([
    {
      repository: "test",
      commit: repo.commitSha,
      rule: "access.json",
      action: "use",
      sources: { leadership: ["dms"] },
      reason: "granted",
    },
    { action: "publish", reason: "no-grant", sources: {} },
    { action: "publish", reason: "granted", sources: { leadership: ["manual"] } },
  ]);
});
test("distinguishes no rule from a rule without the action and deduplicates repeated checks", async () => {
  const repo = await scanTemplateRepo(await fixture({ "hr/access.json": root }), source);
  const groups = new AccessGroups();
  groups.include("service", "oidc");
  for (const folder of ["hr", "hr", "finance"]) expect(permitted(repo, folder, groups, "use")).toBe(false);
  expect([...groups.decisions.values()]).toMatchObject([
    { rule: "hr/access.json", reason: "no-grant" },
    { rule: null, reason: "no-rule" },
  ]);
});

test("catalogs aggregate by effective rule without hiding individual access", async () => {
  const repo = await scanTemplateRepo(await fixture({ "access.json": root, "hr/access.json": root }), source);
  const groups = new AccessGroups();
  groups.include("leadership", "manual");
  for (const folder of ["hr/contracts", "hr/letters", "finance"])
    expect(permitted(repo, folder, groups, "use", "catalog")).toBe(true);
  expect(permitted(repo, "hr/contracts", groups, "use")).toBe(true);
  expect([...groups.decisions.values()]).toMatchObject([
    { rule: "hr/access.json", folder: null },
    { rule: "access.json", folder: null },
    { rule: "hr/access.json", folder: "hr/contracts" },
  ]);
});
