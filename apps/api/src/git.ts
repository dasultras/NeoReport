import { chmod, copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { unescape } from "node:querystring";
import type { TemplateSource } from "@neoreport/shared/env";

const progress = /^(remote: )?([A-Z][a-z ]+: +\d|Total \d|Cloning into )/;

export type RemoteGit = Awaited<ReturnType<typeof remoteGit>>;

// INVARIANT: every Git call to a remote goes through here, some of them hold a database transaction open
export async function remoteGit(source: TemplateSource, baseDir: string, silenceMs = 60_000) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    ...(source.sshKeyFile && {
      GIT_SSH_COMMAND: await sshCommand(source.sshKeyFile, source.knownHostsFile, baseDir),
    }),
  };
  return async (command: "clone" | "ls-remote" | "push", args: string[], cwd?: string): Promise<string> => {
    // WHY: Git's own timeouts miss servers that accept the connection and stay silent, while --progress proves that a long transfer is alive
    const flags = command === "ls-remote" ? [] : ["--progress"];
    const git = Bun.spawn(["git", command, ...flags, ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
    let silent = false;
    const timer = setTimeout(() => {
      silent = true;
      try {
        // WHY: without its process group, Git leaves transport helpers behind that keep these pipes open
        process.kill(-git.pid, "SIGKILL");
      } catch {
        // Git exited in the same moment
      }
    }, silenceMs);
    async function read(stream: ReadableStream<Uint8Array>) {
      const decoder = new TextDecoder();
      let text = "";
      for await (const chunk of stream) {
        timer.refresh();
        text += decoder.decode(chunk, { stream: true });
      }
      return text;
    }
    const [stdout, stderr, exitCode] = await Promise.all([read(git.stdout), read(git.stderr), git.exited]);
    clearTimeout(timer);
    if (exitCode === 0) return stdout;
    const reason = silent
      ? `no answer from the Git server for ${silenceMs / 1000} seconds`
      : stderr
          .split(/[\r\n]+/)
          .filter((line) => line && !progress.test(line))
          .join(" ");
    throw new Error(redact(`git ${command} failed: ${reason}`, source));
  };
}

// INVARIANT: Git and ssh quote remotes with embedded tokens and key paths, and these messages reach logs, admins and MCP clients
export function redact(text: string, { url, pushUrl, sshKeyFile, knownHostsFile }: TemplateSource): string {
  // WHY: servers quote the user name alone, and some hosts take the token there
  const logins = [url, pushUrl].flatMap((remote) => {
    const parsed = URL.parse(remote ?? "");
    if (!parsed?.protocol.startsWith("http")) return [];
    return [parsed.username, parsed.password].filter(Boolean).flatMap((part) => [part, unescape(part)]);
  });
  return [url, pushUrl, sshKeyFile, knownHostsFile, ...logins]
    .filter((value) => value !== undefined)
    .toSorted((a, b) => b.length - a.length)
    .reduce((result, value) => result.replaceAll(value, "<hidden>"), text)
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"]+|(?<=^|[\s'"=:(])\/[^\s'"]+/gi, "<hidden>");
}

async function sshCommand(keyFile: string, knownHostsFile: string | undefined, baseDir: string): Promise<string> {
  // WHY: ssh rejects keys readable by others, and mounted secrets often are
  const key = join(baseDir, "deploy-key");
  await mkdir(baseDir, { recursive: true });
  await copyFile(keyFile, key);
  await chmod(key, 0o600);
  const knownHosts = knownHostsFile ? ` -o UserKnownHostsFile='${knownHostsFile}'` : "";
  return `ssh -i '${key}' -o IdentitiesOnly=yes -o BatchMode=yes${knownHosts}`;
}
