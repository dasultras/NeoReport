import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Environment, parseEnv } from "@neoreport/shared/env";
import { $ } from "bun";
import {
  commitProjectBranch,
  createProjectBranch,
  diffProjectBranch,
  projectBranchDir,
  repoPath,
  writeProjectFile,
} from "./mcp-branch";
import { loadTemplateRepo } from "./templates";

const author = { name: "Alice Example", email: "alice@example.test" };
let workDir: string;
let remote: string;
let env: Environment;
let mainSha: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-mcp-branch-"));
  remote = join(workDir, "remote.git");
  await $`git clone --quiet --bare ${parseEnv({}).GIT_REPO_URL} ${remote}`;
  env = parseEnv({ GIT_REPO_URL: remote });
  mainSha = (await loadTemplateRepo(env, join(workDir, "repo"))).commitSha;
}, 60_000);

afterAll(() => rm(workDir, { recursive: true, force: true }));

describe("project branches", () => {
  test("commits with the MCP user as author and pushes only the project branch", async () => {
    const branch = "mcp/kunde-a";
    expect(await createProjectBranch(env, branch)).toEqual({ branch, baseCommitSha: mainSha });
    await expect(createProjectBranch(env, branch)).rejects.toThrow("already exists");

    await writeProjectFile(branch, "templates/rechnung/notiz.md", "Hallo\n");
    expect(await diffProjectBranch(env, branch)).toMatchObject({
      status: "A  templates/rechnung/notiz.md\n",
      diff: expect.stringContaining("+Hallo"),
    });
    await expect(commitProjectBranch(env, branch, " ", author, false)).rejects.toThrow("message");

    const { commitSha, pushed } = await commitProjectBranch(env, branch, "Notiz ergänzt", author, true);

    expect(pushed).toBe(true);
    expect((await $`git --git-dir ${remote} log -1 --format=%H%n%an%n%ae%n%s ${branch}`.text()).split("\n")).toEqual([
      commitSha,
      author.name,
      author.email,
      "Notiz ergänzt",
      "",
    ]);
    expect((await $`git --git-dir ${remote} rev-parse main`.text()).trim()).toBe(mainSha);
    await expect(commitProjectBranch(env, branch, "Nochmal", author, false)).rejects.toThrow("Nothing to commit");
  }, 60_000);

  test.each([
    "main",
    "master",
    "mcp",
    "mcp/",
    "feature/x",
    "../evil",
    "--option",
    "mcp/../x",
    "mcp//x",
    "mcp/x.lock",
    "mcp/x/",
  ])("rejects branch name %p", async (branch) => {
    await expect(createProjectBranch(env, branch)).rejects.toThrow("Invalid branch name");
  });

  test("rejects branches that were not created", async () => {
    await expect(projectBranchDir("mcp/unbekannt")).rejects.toThrow("Unknown project branch");
  });

  test("writes JSON only when it parses and never outside the workspace", async () => {
    const branch = "mcp/sicherheit";
    await createProjectBranch(env, branch);
    const dir = await projectBranchDir(branch);
    await symlink(workDir, join(dir, "templates/ausbruch"));

    await expect(writeProjectFile(branch, "templates/rechnung/schema.json", "{")).rejects.toThrow("Invalid JSON");
    await Promise.all(
      [
        ".git/config",
        ".gitattributes",
        "templates/../.git/config",
        "../remote.git/config",
        "/etc/passwd",
        "templates//x",
        "templates/ausbruch/x.typ",
      ].map((path) => expect(writeProjectFile(branch, path, "x")).rejects.toThrow("Invalid path")),
    );
    await expect(repoPath(dir, "templates/ausbruch/remote.git/config")).rejects.toThrow("Invalid path");
  }, 60_000);
});
