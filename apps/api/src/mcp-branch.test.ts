import { cloneDemo, demoSource } from "./test-source";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { $ } from "bun";
import {
  commitProjectBranch,
  createProjectBranch,
  deleteProjectFile,
  diffProjectBranch,
  editProjectFile,
  listRepoFiles,
  projectBranchDir,
  repoPath,
  writeProjectFile,
} from "./mcp-branch";
import { type TemplateRepo, loadTemplateRepo } from "./templates";

const groups = new Set(["hr"]);
const aliceId = "user-alice";
const bobId = "user-bob";
const author = { name: "Alice Example", email: "alice@example.test" };
let workDir: string;
let remote: string;
let repo: TemplateRepo;
let mainSha: string;
let publishedDir: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-mcp-branch-"));
  remote = join(workDir, "remote.git");
  const { url } = await cloneDemo(join(workDir, "source"));
  await $`git clone --quiet --bare ${url} ${remote}`;
  repo = await loadTemplateRepo({ ...demoSource, url: remote }, join(workDir, "repo"));
  repo.access.clear();
  repo.access.set("access.json", { hr: ["edit"] });
  ({ commitSha: mainSha, dir: publishedDir } = repo);
}, 60_000);

afterAll(() => rm(workDir, { recursive: true, force: true }));

describe("project branches", () => {
  test("commits with the MCP user as author, pushes only the project branch, and resumes after restart", async () => {
    const branch = "mcp/kunde-a";
    expect(await createProjectBranch(repo, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: mainSha,
      resumed: false,
    });
    expect(await Bun.file(join(await projectBranchDir(repo, aliceId, branch), ".git/config")).text()).not.toContain(
      remote,
    );

    await writeProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "Hallo\n");
    expect(await createProjectBranch(repo, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: mainSha,
      resumed: true,
    });
    expect(await diffProjectBranch(repo, groups, aliceId, branch)).toMatchObject({
      status: "A  templates/rechnung/notiz.md\n",
      diff: expect.stringContaining("+Hallo"),
    });
    await expect(commitProjectBranch(repo, groups, aliceId, branch, " ", author, false)).rejects.toThrow("message");

    const { commitSha, pushed } = await commitProjectBranch(
      repo,
      groups,
      aliceId,
      branch,
      "Notiz ergänzt",
      author,
      true,
    );

    expect(pushed).toBe(true);
    const ref = (
      await $`git --git-dir ${remote} for-each-ref --format='%(refname)' 'refs/heads/mcp/*/kunde-a'`.text()
    ).trim();
    expect(ref).toMatch(/^refs\/heads\/mcp\/[^/]+\/kunde-a$/);
    expect((await $`git --git-dir ${remote} log -1 --format=%H%n%an%n%ae%n%s ${ref}`.text()).split("\n")).toEqual([
      commitSha,
      author.name,
      author.email,
      "Notiz ergänzt",
      "",
    ]);
    expect((await $`git --git-dir ${remote} rev-parse main`.text()).trim()).toBe(mainSha);
    await expect(commitProjectBranch(repo, groups, aliceId, branch, "Nochmal", author, false)).rejects.toThrow(
      "Nothing to commit",
    );
    expect(await createProjectBranch(repo, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: mainSha,
      resumed: true,
    });

    await rm(await projectBranchDir(repo, aliceId, branch), { recursive: true, force: true });
    expect(await createProjectBranch(repo, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: commitSha,
      resumed: true,
    });
    await writeProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "Hallo 2\n");
    const followUp = await commitProjectBranch(repo, groups, aliceId, branch, "Notiz aktualisiert", author, true);
    expect(followUp.pushed).toBe(true);
    expect((await $`git --git-dir ${remote} rev-parse ${ref}`.text()).trim()).toBe(followUp.commitSha);
  }, 60_000);

  test("leaves no partial clone behind when creating a branch fails", async () => {
    const branch = "mcp/kaputt";
    const userDir = dirname(await projectBranchDir(repo, aliceId, "mcp/kunde-a"));

    await expect(
      createProjectBranch({ ...repo, source: { ...repo.source, branch: "gibt-es-nicht" } }, aliceId, branch),
    ).rejects.toThrow("git clone failed");
    expect((await readdir(userDir)).toSorted()).toEqual(["mcp%2Fkunde-a"]);
    await expect(projectBranchDir(repo, aliceId, branch)).rejects.toThrow("Unknown project branch");
  }, 60_000);

  test("isolates uncommitted work per user even for the same branch name", async () => {
    const branch = "mcp/geteilt";
    await createProjectBranch(repo, aliceId, branch);
    await createProjectBranch(repo, bobId, branch);
    await writeProjectFile(repo, aliceId, branch, "templates/rechnung/alice.md", "Alice\n");

    expect(await diffProjectBranch(repo, groups, bobId, branch)).toEqual({ status: "", diff: "" });
  }, 60_000);

  test("resumes each user's own pushed commit for the same branch name", async () => {
    const branch = "mcp/hr/contract";
    const path = "templates/rechnung/notiz.md";
    async function push(id: string) {
      expect(await createProjectBranch(repo, id, branch)).toEqual({ branch, baseCommitSha: mainSha, resumed: false });
      await writeProjectFile(repo, id, branch, path, id);
      const { commitSha } = await commitProjectBranch(repo, groups, id, branch, "Note", author, true);
      await rm(await projectBranchDir(repo, id, branch), { recursive: true, force: true });
      return commitSha;
    }
    const aliceSha = await push(aliceId);
    const bobSha = await push(bobId);
    expect(await createProjectBranch(repo, aliceId, branch)).toEqual({
      branch,
      baseCommitSha: aliceSha,
      resumed: true,
    });
    expect(await createProjectBranch(repo, bobId, branch)).toEqual({ branch, baseCommitSha: bobSha, resumed: true });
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
    await expect(createProjectBranch(repo, aliceId, branch)).rejects.toThrow("Invalid branch name");
  });

  test("rejects branches that were not created", async () => {
    await expect(projectBranchDir(repo, aliceId, "mcp/unbekannt")).rejects.toThrow("Unknown project branch");
  });

  test("writes JSON only when it parses and never outside the workspace", async () => {
    const branch = "mcp/sicherheit";
    await createProjectBranch(repo, aliceId, branch);
    const dir = await projectBranchDir(repo, aliceId, branch);
    await symlink(workDir, join(dir, "templates/ausbruch"));

    await expect(writeProjectFile(repo, aliceId, branch, "templates/rechnung/schema.json", "{")).rejects.toThrow(
      "Invalid JSON",
    );
    await Promise.all(
      [
        ".git/config",
        "access.json",
        "templates/hr/access.json",
        "templates/Access.JSON",
        ".gitattributes",
        "templates/../.git/config",
        "../remote.git/config",
        "/etc/passwd",
        "templates//x",
        "templates\\rechnung\\main.typ",
        "templates/rechnung./main.typ",
        "templates/rechnung /main.typ",
        "templates/rechnung/main.typ:stream",
        "templates/Nul .txt",
        "templates/COM¹/main.typ",
        "templates/git~1/config",
        "templates/ausbruch/x.typ",
      ].map((path) => expect(writeProjectFile(repo, aliceId, branch, path, "x")).rejects.toThrow("Invalid path")),
    );
    await expect(repoPath(dir, "templates/ausbruch/remote.git/config")).rejects.toThrow("Invalid path");
    await expect(listRepoFiles(dir, "templates/ausbruch")).rejects.toThrow("Invalid path");
  }, 60_000);

  test("lists the working tree files including new and without deleted ones", async () => {
    const branch = "mcp/dateien";
    await createProjectBranch(repo, aliceId, branch);
    const dir = await projectBranchDir(repo, aliceId, branch);
    const published = await listRepoFiles(publishedDir);

    expect(published).toContain("templates/rechnung/main.typ");
    expect(published).toEqual(published.toSorted());
    expect(published.filter((path) => path.split("/").some((segment) => segment.startsWith(".")))).toEqual([]);
    expect(await listRepoFiles(dir)).toEqual(published);

    const directory = "templates/50/Hilfe zur Pflege/Bußgeldbescheid";
    const path = `${directory}/Hinweis & Kosten (Entwurf) #1.md`;
    await writeProjectFile(repo, aliceId, branch, path, "Neu\n");
    await editProjectFile(repo, aliceId, branch, path, "Neu", "Entwurf");
    await deleteProjectFile(repo, aliceId, branch, "templates/rechnung/example.json");
    const files = await listRepoFiles(dir);

    expect(await Bun.file(await repoPath(dir, path)).text()).toBe("Entwurf\n");
    expect(files).toContain(path);
    expect(await listRepoFiles(dir, directory)).toEqual([path]);
    expect(files).not.toContain("templates/rechnung/example.json");
    expect(await listRepoFiles(dir, "templates/rechnung")).toEqual(
      files.filter((file) => file.startsWith("templates/rechnung/")),
    );
    expect(await listRepoFiles(dir, "/templates/rechnung/")).toEqual(await listRepoFiles(dir, "templates/rechnung"));
    expect(await listRepoFiles(dir, "templates/rech")).toEqual([]);
    expect(await listRepoFiles(dir, "gibt-es-nicht")).toEqual([]);

    await diffProjectBranch(repo, groups, aliceId, branch);
    expect(await listRepoFiles(dir)).toEqual(files);
    await deleteProjectFile(repo, aliceId, branch, path);
    expect(await listRepoFiles(dir, directory)).toEqual([]);
  }, 60_000);

  test("edits a file only when old text matches exactly once", async () => {
    const branch = "mcp/bearbeiten";
    await createProjectBranch(repo, aliceId, branch);
    const file = join(await projectBranchDir(repo, aliceId, branch), "templates/rechnung/notiz.md");
    await writeProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "eins $& zwei\nzwei\n");

    await editProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "eins $&", "1 $'");
    expect(await Bun.file(file).text()).toBe("1 $' zwei\nzwei\n");

    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "drei", "3")).rejects.toThrow(
      "old_text matches 0 times in templates/rechnung/notiz.md",
    );
    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung/notiz.md", "zwei", "2")).rejects.toThrow(
      "old_text matches more than once in templates/rechnung/notiz.md",
    );
    await writeProjectFile(repo, aliceId, branch, "templates/rechnung/klammern.md", "a }}} b\n");
    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung/klammern.md", "}}", "]")).rejects.toThrow(
      "old_text matches more than once",
    );
    await deleteProjectFile(repo, aliceId, branch, "templates/rechnung/klammern.md");
    const schemaFile = join(await projectBranchDir(repo, aliceId, branch), "templates/rechnung/schema.json");
    const schema = await Bun.file(schemaFile).text();
    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung/schema.json", schema, "{")).rejects.toThrow(
      "Invalid JSON",
    );
    expect(await Bun.file(schemaFile).text()).toBe(schema);
    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung/fehlt.md", "x", "y")).rejects.toThrow(
      "Not found: templates/rechnung/fehlt.md",
    );
    await expect(editProjectFile(repo, aliceId, branch, "fonts/FiraSans-Regular.ttf", "a", "b")).rejects.toThrow(
      "Not a text file: fonts/FiraSans-Regular.ttf",
    );
    await expect(editProjectFile(repo, aliceId, branch, "templates/rechnung", "a", "b")).rejects.toThrow(
      "Not found: templates/rechnung",
    );
    expect(await Bun.file(file).text()).toBe("1 $' zwei\nzwei\n");
    expect((await diffProjectBranch(repo, groups, aliceId, branch)).status).toBe("A  templates/rechnung/notiz.md\n");
  }, 60_000);

  test("deletes files but no directories, missing files or paths outside the workspace", async () => {
    const branch = "mcp/loeschen";
    await createProjectBranch(repo, aliceId, branch);
    const dir = await projectBranchDir(repo, aliceId, branch);
    await symlink(join(dir, "templates/rechnung/main.typ"), join(dir, "templates/rechnung/link.typ"));
    await symlink(join(dir, "templates"), join(dir, "verweis"));

    await deleteProjectFile(repo, aliceId, branch, "templates/rechnung/example.json");

    expect((await diffProjectBranch(repo, groups, aliceId, branch)).status).toContain(
      "D  templates/rechnung/example.json\n",
    );
    await expect(deleteProjectFile(repo, aliceId, branch, "templates/rechnung/example.json")).rejects.toThrow(
      "Not found: templates/rechnung/example.json",
    );
    await expect(deleteProjectFile(repo, aliceId, branch, "templates/rechnung")).rejects.toThrow("Not a file");
    await Promise.all(
      [
        "templates/../README.md",
        "../remote.git/config",
        ".git/config",
        "templates/rechnung/link.typ",
        "verweis/rechnung/main.typ",
      ].map((path) => expect(deleteProjectFile(repo, aliceId, branch, path)).rejects.toThrow("Invalid path")),
    );
    expect(await Bun.file(join(dir, "templates/rechnung/main.typ")).exists()).toBe(true);
    expect(await Bun.file(join(dir, "README.md")).exists()).toBe(true);
  }, 60_000);
});
