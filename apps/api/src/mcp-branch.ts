import { lstat, mkdir, mkdtemp, rename, rm, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Environment } from "@neoreport/shared/env";
import { $ } from "bun";
import { gitEnv, templateRepo } from "./templates";

// INVARIANT: agents only ever write branches under mcp/, so GIT_BRANCH and human branches stay untouched
const branchPattern = /^mcp\/[a-z0-9][a-z0-9-]*(?:[./][a-z0-9][a-z0-9-]*)*$/;
// Trailing dots/spaces and 8.3 aliases can resolve to a different file on Windows.
const invalidSegmentPattern = /^[.\s]|[.\s]$|[<>:"\\|?*~\p{Cc}]/u;
const devicePattern = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i;

type Author = { name: string; email: string };

function branchesDir(): string {
  return join(dirname(templateRepo().dir), "branches");
}

function branchPath(userId: string, branch: string): string {
  if (!userId.trim()) throw new Error("Missing user id");
  if (branch.length > 64 || !branchPattern.test(branch) || branch.endsWith(".lock")) {
    throw new Error(`Invalid branch name ${JSON.stringify(branch)}, expected e.g. mcp/kunde-a`);
  }
  return join(branchesDir(), encodeURIComponent(userId), encodeURIComponent(branch));
}

export async function projectBranchDir(userId: string, branch: string): Promise<string> {
  const dir = branchPath(userId, branch);
  if (!(await stat(dir).catch(() => undefined))) {
    throw new Error(`Unknown project branch ${branch}, create it with create_project_branch first`);
  }
  return dir;
}

function validSegment(segment: string): boolean {
  return segment.length > 0 && !invalidSegmentPattern.test(segment) && !devicePattern.test(segment);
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
  env: Environment,
  userId: string,
  branch: string,
): Promise<{ branch: string; baseCommitSha: string; resumed: boolean }> {
  const dir = branchPath(userId, branch);
  if (await stat(dir).catch(() => undefined)) {
    return { branch, baseCommitSha: (await git(dir, ["rev-parse", "refs/neoreport/base"])).trim(), resumed: true };
  }
  await mkdir(dirname(dir), { recursive: true });
  const gitOptions = await gitEnv(env, branchesDir());
  const pushRemote = env.GIT_MCP_PUSH_URL ?? env.GIT_REPO_URL;
  const remoteExists =
    (await $`git ls-remote --exit-code --heads ${pushRemote} ${branch}`.env(gitOptions).quiet().nothrow()).exitCode ===
    0;
  const cloneRemote = remoteExists ? pushRemote : env.GIT_REPO_URL;
  const cloneBranch = remoteExists ? branch : env.GIT_BRANCH;
  // INVARIANT: "~" never occurs in branch names, and only a fully prepared clone is renamed to dir, so resume never sees a half-set-up branch
  const staging = await mkdtemp(join(dirname(dir), "~"));
  try {
    await git(
      dirname(dir),
      ["clone", "--quiet", "--depth", "1", "--single-branch", "--branch", cloneBranch, cloneRemote, staging],
      gitOptions,
      cloneRemote,
    );
    // WHY: Typst can read /.git/config under --root, so drop the remote URL with any embedded token
    await git(staging, ["remote", "remove", "origin"]);
    await git(staging, ["update-ref", "refs/neoreport/base", "HEAD"]);
    if (!remoteExists) await git(staging, ["switch", "--quiet", "--create", branch]);
    await rename(staging, dir);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  return { branch, baseCommitSha: (await git(dir, ["rev-parse", "HEAD"])).trim(), resumed: remoteExists };
}

export async function writeProjectFile(userId: string, branch: string, path: string, content: string): Promise<void> {
  const dir = await projectBranchDir(userId, branch);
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
  userId: string,
  branch: string,
  path: string,
  oldText: string,
  newText: string,
): Promise<void> {
  const file = Bun.file(await repoPath(await projectBranchDir(userId, branch), path));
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
  await writeProjectFile(userId, branch, path, text.slice(0, first) + newText + text.slice(first + oldText.length));
}

export async function deleteProjectFile(userId: string, branch: string, path: string): Promise<void> {
  const file = await repoPath(await projectBranchDir(userId, branch), path);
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

export async function diffProjectBranch(userId: string, branch: string): Promise<{ status: string; diff: string }> {
  const dir = await projectBranchDir(userId, branch);
  await git(dir, ["add", "--all"]);
  return {
    status: await git(dir, ["status", "--short"]),
    diff: await git(dir, ["diff", "--cached", "refs/neoreport/base"]),
  };
}

export async function commitProjectBranch(
  env: Environment,
  userId: string,
  branch: string,
  message: string,
  author: Author,
  push: boolean,
): Promise<{ branch: string; commitSha: string; pushed: boolean }> {
  if (!message.trim()) throw new Error("Commit message must not be empty");
  const dir = await projectBranchDir(userId, branch);
  await git(dir, ["add", "--all"]);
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
    const remote = env.GIT_MCP_PUSH_URL ?? env.GIT_REPO_URL;
    // INVARIANT: an explicit refspec without "+" pushes only this branch and never forces
    await git(
      dir,
      ["push", "--quiet", remote, `refs/heads/${branch}:refs/heads/${branch}`],
      await gitEnv(env, branchesDir()),
      remote,
    );
  }
  return { branch, commitSha: (await git(dir, ["rev-parse", "HEAD"])).trim(), pushed: push };
}
