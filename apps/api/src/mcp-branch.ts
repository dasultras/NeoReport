import { lstat, mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Environment } from "@neoreport/shared/env";
import { $ } from "bun";
import { gitEnv, templateRepo } from "./templates";

// INVARIANT: agents only ever write branches under mcp/, so GIT_BRANCH and human branches stay untouched
const branchPattern = /^mcp\/[a-z0-9][a-z0-9-]*(?:[./][a-z0-9][a-z0-9-]*)*$/;
const segmentPattern = /^[\w-][\w.-]*$/;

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

export async function repoPath(dir: string, path: string): Promise<string> {
  const segments = path.split("/");
  if (!segments.every((segment) => segmentPattern.test(segment))) throw new Error(`Invalid path ${path}`);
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
  if (await stat(dir).catch(() => undefined)) throw new Error(`Project branch ${branch} already exists`);
  await mkdir(dirname(dir), { recursive: true });
  const gitOptions = await gitEnv(env, branchesDir());
  const pushRemote = env.GIT_MCP_PUSH_URL ?? env.GIT_REPO_URL;
  const remoteExists =
    (await $`git ls-remote --exit-code --heads ${pushRemote} ${branch}`.env(gitOptions).quiet().nothrow()).exitCode ===
    0;
  const cloneRemote = remoteExists ? pushRemote : env.GIT_REPO_URL;
  const cloneBranch = remoteExists ? branch : env.GIT_BRANCH;
  await git(
    dirname(dir),
    ["clone", "--quiet", "--depth", "1", "--single-branch", "--branch", cloneBranch, cloneRemote, dir],
    gitOptions,
    cloneRemote,
  );
  // WHY: Typst can read /.git/config under --root, so drop the remote URL with any embedded token
  await git(dir, ["remote", "remove", "origin"]);
  await git(dir, ["update-ref", "refs/neoreport/base", "HEAD"]);
  if (!remoteExists) await git(dir, ["switch", "--quiet", "--create", branch]);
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
