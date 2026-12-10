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

const aliceId = "user-alice";
const bobId = "user-bob";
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
  test("commits with the MCP user as author, pushes only the project branch, and resumes after restart", async () => {
    const branch = "mcp/kunde-a";
    expect(await createProjectBranch(env, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: mainSha,
      resumed: false,
    });
    await expect(createProjectBranch(env, aliceId, branch)).rejects.toThrow("already exists");
    expect(await Bun.file(join(await projectBranchDir(aliceId, branch), ".git/config")).text()).not.toContain(remote);

    await writeProjectFile(aliceId, branch, "templates/rechnung/notiz.md", "Hallo\n");
    expect(await diffProjectBranch(aliceId, branch)).toMatchObject({
      status: "A  templates/rechnung/notiz.md\n",
      diff: expect.stringContaining("+Hallo"),
    });
    await expect(commitProjectBranch(env, aliceId, branch, " ", author, false)).rejects.toThrow("message");

    const { commitSha, pushed } = await commitProjectBranch(env, aliceId, branch, "Notiz ergänzt", author, true);

    expect(pushed).toBe(true);
    expect((await $`git --git-dir ${remote} log -1 --format=%H%n%an%n%ae%n%s ${branch}`.text()).split("\n")).toEqual([
      commitSha,
      author.name,
      author.email,
      "Notiz ergänzt",
      "",
    ]);
    expect((await $`git --git-dir ${remote} rev-parse main`.text()).trim()).toBe(mainSha);
    await expect(commitProjectBranch(env, aliceId, branch, "Nochmal", author, false)).rejects.toThrow(
      "Nothing to commit",
    );

    await rm(await projectBranchDir(aliceId, branch), { recursive: true, force: true });
    expect(await createProjectBranch(env, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: commitSha,
      resumed: true,
    });
    await writeProjectFile(aliceId, branch, "templates/rechnung/notiz.md", "Hallo 2\n");
    const followUp = await commitProjectBranch(env, aliceId, branch, "Notiz aktualisiert", author, true);
    expect(followUp.pushed).toBe(true);
    expect((await $`git --git-dir ${remote} rev-parse ${branch}`.text()).trim()).toBe(followUp.commitSha);
  }, 60_000);

  test("isolates uncommitted work per user even for the same branch name", async () => {
    const branch = "mcp/geteilt";
    await createProjectBranch(env, aliceId, branch);
    await createProjectBranch(env, bobId, branch);
    await writeProjectFile(aliceId, branch, "templates/rechnung/alice.md", "Alice\n");

    expect(await diffProjectBranch(bobId, branch)).toEqual({ status: "", diff: "" });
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
    await expect(createProjectBranch(env, aliceId, branch)).rejects.toThrow("Invalid branch name");
  });

  test("rejects branches that were not created", async () => {
    await expect(projectBranchDir(aliceId, "mcp/unbekannt")).rejects.toThrow("Unknown project branch");
  });

  test("writes JSON only when it parses and never outside the workspace", async () => {
    const branch = "mcp/sicherheit";
    await createProjectBranch(env, aliceId, branch);
    const dir = await projectBranchDir(aliceId, branch);
    await symlink(workDir, join(dir, "templates/ausbruch"));

    await expect(writeProjectFile(aliceId, branch, "templates/rechnung/schema.json", "{")).rejects.toThrow(
      "Invalid JSON",
    );
    await Promise.all(
      [
        ".git/config",
        ".gitattributes",
        "templates/../.git/config",
        "../remote.git/config",
        "/etc/passwd",
        "templates//x",
        "templates/ausbruch/x.typ",
      ].map((path) => expect(writeProjectFile(aliceId, branch, path, "x")).rejects.toThrow("Invalid path")),
    );
    await expect(repoPath(dir, "templates/ausbruch/remote.git/config")).rejects.toThrow("Invalid path");
  }, 60_000);
});
