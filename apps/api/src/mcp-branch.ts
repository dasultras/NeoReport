import { lstat, mkdir, mkdtemp, rename, rm, stat, unlink } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { $ } from "bun";
import { accessFile, permitted } from "./template-access";
import { gitEnv, type TemplateRepo } from "./templates";

// INVARIANT: agents only ever write branches under mcp/, so the published branch and human branches stay untouched
const branchPattern = /^mcp\/[a-z0-9][a-z0-9-]*(?:[./][a-z0-9][a-z0-9-]*)*$/;
// Trailing dots/spaces and 8.3 aliases can resolve to a different file on Windows.
const invalidSegmentPattern = /^[.\s]|[.\s]$|[<>:"\\|?*~\p{Cc}]/u;
const devicePattern = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i;

type Author = { name: string; email: string };

function branchesDir(repo: TemplateRepo): string {
  return join(
    dirname(repo.dir),
    "branches",
    new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([repo.source.url, repo.source.branch, repo.source.pushUrl]))
      .digest("hex"),
  );
}

function branchPath(repo: TemplateRepo, userId: string, branch: string): string {
  if (!userId.trim()) throw new Error("Missing user id");
  if (branch.length > 64 || !branchPattern.test(branch) || branch.endsWith(".lock")) {
    throw new Error(`Invalid branch name ${JSON.stringify(branch)}, expected e.g. mcp/kunde-a`);
  }
  return join(branchesDir(repo), encodeURIComponent(userId), encodeURIComponent(branch));
}

function remoteBranch(userId: string, branch: string): string {
  const owner = new Bun.CryptoHasher("sha256").update(userId).digest("hex");
  return `mcp/${owner}/${branch.slice("mcp/".length)}`;
}

export async function projectBranchDir(repo: TemplateRepo, userId: string, branch: string): Promise<string> {
  const dir = branchPath(repo, userId, branch);
  if (!(await stat(dir).catch(() => undefined))) {
    throw new Error(`Unknown project branch ${branch}, create it with create_project_branch first`);
  }
  return dir;
}

function validSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    !accessFile.test(segment) &&
    !invalidSegmentPattern.test(segment) &&
    !devicePattern.test(segment)
  );
}

export async function repoPath(dir: string, path: string): Promise<string> {
  const segments = path.split("/");
  if (!segments.every(validSegment)) throw new Error(`Invalid path ${path}`);
  const prefixes = segments.map((_, index) => join(dir, ...segments.slice(0, index + 1)));
  const stats = await Promise.all(prefixes.map((prefix) => lstat(prefix).catch(() => undefined)));
  if (stats.some((entry) => entry?.isSymbolicLink())) throw new Error(`Invalid path ${path}`);
  return prefixes.at(-1)!;
}

async function git(dir: string, args: string[], env?: Record<string, string | undefined>, secret?: string) {
  const result = await $`git -C ${dir} ${args}`
    .env(env ?? process.env)
    .quiet()
    .nothrow();
  const stderr = result.stderr.toString().trim();
  if (result.exitCode !== 0) {
    throw new Error(`git ${args[0]} failed: ${secret ? stderr.replaceAll(secret, "<remote>") : stderr}`);
  }
  return result.stdout.toString();
}

export async function createProjectBranch(
  repo: TemplateRepo,
  userId: string,
  branch: string,
): Promise<{ branch: string; baseCommitSha: string; resumed: boolean }> {
  const dir = branchPath(repo, userId, branch);
  if (await stat(dir).catch(() => undefined)) {
    return { branch, baseCommitSha: (await git(dir, ["rev-parse", "refs/neoreport/base"])).trim(), resumed: true };
  }
  await mkdir(dirname(dir), { recursive: true });
  const gitOptions = await gitEnv(repo.source, branchesDir(repo));
  const pushRemote = repo.source.pushUrl ?? repo.source.url;
  const personal = remoteBranch(userId, branch);
  const refs = await $`git ls-remote --exit-code --heads ${pushRemote} refs/heads/${personal}`
    .env(gitOptions)
    .quiet()
    .nothrow();
  const remoteExists = refs.exitCode === 0;
  const cloneRemote = remoteExists ? pushRemote : repo.source.url;
  const cloneBranch = remoteExists ? personal : repo.source.branch;
  // INVARIANT: "~" never occurs in branch names, and only a fully prepared clone is renamed to dir, so resume never sees a half-set-up branch
  const staging = await mkdtemp(join(dirname(dir), "~"));
  try {
    await git(
      dirname(dir),
      [
        "clone",
        "--quiet",
        ...(remoteExists ? [] : ["--depth", "1"]),
        "--single-branch",
        "--branch",
        cloneBranch,
        cloneRemote,
        staging,
      ],
      gitOptions,
      cloneRemote,
    );
    // WHY: Typst can read /.git/config under --root, so drop the remote URL with any embedded token
    await git(staging, ["remote", "remove", "origin"]);
    await git(staging, ["update-ref", "refs/neoreport/base", "HEAD"]);
    await git(staging, ["branch", "--move", branch]);
    await rename(staging, dir);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  return { branch, baseCommitSha: (await git(dir, ["rev-parse", "HEAD"])).trim(), resumed: remoteExists };
}

export async function writeProjectFile(
  repo: TemplateRepo,
  userId: string,
  branch: string,
  path: string,
  content: string,
): Promise<void> {
  const dir = await projectBranchDir(repo, userId, branch);
  const file = await repoPath(dir, path);
  if (path.endsWith(".json")) {
    try {
      JSON.parse(content);
    } catch (error) {
      throw new Error(`Invalid JSON in ${path}: ${(error as Error).message}`, { cause: error });
    }
  }
  await mkdir(dirname(file), { recursive: true });
  await Bun.write(file, content);
}

export async function editProjectFile(
  repo: TemplateRepo,
  userId: string,
  branch: string,
  path: string,
  oldText: string,
  newText: string,
): Promise<void> {
  const file = Bun.file(await repoPath(await projectBranchDir(repo, userId, branch), path));
  if (!(await file.exists())) throw new Error(`Not found: ${path}, see list_repo_files for existing files`);
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`Not a text file: ${path}`);
  const first = text.indexOf(oldText);
  if (first === -1 || text.indexOf(oldText, first + 1) !== -1) {
    const [matches, hint] =
      first === -1 ? ["0 times", "copy old_text exactly"] : ["more than once", "extend old_text until it is unique"];
    throw new Error(
      `old_text matches ${matches} in ${path}, expected exactly once: read the file with read_repo_file and ${hint}`,
    );
  }
  await writeProjectFile(
    repo,
    userId,
    branch,
    path,
    text.slice(0, first) + newText + text.slice(first + oldText.length),
  );
}

export async function deleteProjectFile(
  repo: TemplateRepo,
  userId: string,
  branch: string,
  path: string,
): Promise<void> {
  const file = await repoPath(await projectBranchDir(repo, userId, branch), path);
  const entry = await lstat(file).catch(() => undefined);
  if (!entry) throw new Error(`Not found: ${path}, see list_repo_files for existing files`);
  if (!entry.isFile()) throw new Error(`Not a file: ${path}`);
  await unlink(file);
}

export async function listRepoFiles(dir: string, prefix = ""): Promise<string[]> {
  const directory = prefix.replace(/^\/+|\/+$/g, "");
  if (directory) await repoPath(dir, directory);
  const list = async (...flags: string[]) => (await git(dir, ["ls-files", "-z", ...flags])).split("\0").filter(Boolean);
  const deleted = new Set(await list("--deleted"));
  return (await list("--cached", "--others", "--exclude-standard"))
    .filter(
      (path) =>
        !deleted.has(path) && (!directory || path.startsWith(`${directory}/`)) && path.split("/").every(validSegment),
    )
    .toSorted();
}

export function allowedPaths(
  repo: TemplateRepo,
  paths: string[],
  groups: ReadonlySet<string>,
  action: "edit" | "publish",
): boolean {
  return (
    paths.length > 0 &&
    paths.every(
      (path) =>
        path.split("/").every(validSegment) &&
        permitted(repo, path.includes("/") ? posix.dirname(path) : "", groups, action),
    )
  );
}

async function stage(repo: TemplateRepo, groups: ReadonlySet<string>, dir: string) {
  await git(dir, ["add", "--all"]);
  const paths = await git(dir, ["diff", "--cached", "--name-only", "--no-renames", "-z", "refs/neoreport/base"]);
  if (paths && !allowedPaths(repo, paths.split("\0").filter(Boolean), groups, "edit")) throw new Error("Forbidden");
}

export async function diffProjectBranch(
  repo: TemplateRepo,
  groups: ReadonlySet<string>,
  userId: string,
  branch: string,
): Promise<{ status: string; diff: string }> {
  const dir = await projectBranchDir(repo, userId, branch);
  await stage(repo, groups, dir);
  return {
    status: await git(dir, ["status", "--short"]),
    diff: await git(dir, ["diff", "--cached", "refs/neoreport/base"]),
  };
}

export async function commitProjectBranch(
  repo: TemplateRepo,
  groups: ReadonlySet<string>,
  userId: string,
  branch: string,
  message: string,
  author: Author,
  push: boolean,
): Promise<{ branch: string; commitSha: string; pushed: boolean }> {
  if (!message.trim()) throw new Error("Commit message must not be empty");
  const dir = await projectBranchDir(repo, userId, branch);
  await stage(repo, groups, dir);
  const staged = (await $`git -C ${dir} diff --cached --quiet`.quiet().nothrow()).exitCode !== 0;
  if (staged) {
    await git(dir, [
      "-c",
      `user.name=${author.name}`,
      "-c",
      `user.email=${author.email}`,
      "commit",
      "--quiet",
      "--no-verify",
      "--message",
      message,
    ]);
  } else if (!push) {
    throw new Error("Nothing to commit");
  }
  if (push) {
    const remote = repo.source.pushUrl ?? repo.source.url;
    // INVARIANT: an explicit refspec without "+" pushes only this branch and never forces
    await git(
      dir,
      ["push", "--quiet", remote, `refs/heads/${branch}:refs/heads/${remoteBranch(userId, branch)}`],
      await gitEnv(repo.source, branchesDir(repo)),
      remote,
    );
  }
  return { branch, commitSha: (await git(dir, ["rev-parse", "HEAD"])).trim(), pushed: push };
}
