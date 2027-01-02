import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { redact, remoteGit } from "./git";
import { loadErrors, loadTemplateRepo } from "./templates";

const source = { id: "hr", name: "Personal", branch: "main" };
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "neoreport-git-"));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

test("gives up on a server that accepts the connection and never answers", async () => {
  const closed = Promise.withResolvers<void>();
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {}, close: () => closed.resolve() },
  });
  try {
    // WHY: Git's low-speed limit ends silent HTTP requests, but not a silent TLS handshake
    const url = `https://127.0.0.1:${server.port}/hr.git`;
    const git = await remoteGit({ ...source, url }, dir, 300);
    await expect(git("ls-remote", [url])).rejects.toThrow("no answer from the Git server for 0.3 seconds");
    await closed.promise;
  } finally {
    server.stop(true);
  }
});

test("lets a slow clone run longer than the limit while it reports progress", async () => {
  const remote = join(dir, "slow.git");
  await $`git init --quiet -b main ${remote}`;
  await $`git -C ${remote} -c user.name=Test -c user.email=test@example.test commit --allow-empty -qm fixture`;
  const ssh = join(dir, "slow-ssh.sh");
  await Bun.write(
    ssh,
    `for step in 1 2 3 4 5; do echo "remote: step $step" >&2; sleep 0.3; done; exec git upload-pack '${remote}'`,
  );
  const { GIT_SSH_COMMAND, GIT_SSH_VARIANT } = process.env;
  Object.assign(process.env, { GIT_SSH_COMMAND: `sh '${ssh}'`, GIT_SSH_VARIANT: "simple" });
  try {
    const url = "ssh://git.example/slow.git";
    const git = await remoteGit({ ...source, url }, dir, 1000);
    await git("clone", [url, join(dir, "clone")]);
    expect(await Bun.file(join(dir, "clone/.git/HEAD")).text()).toContain("refs/heads/main");
  } finally {
    for (const [key, value] of Object.entries({ GIT_SSH_COMMAND, GIT_SSH_VARIANT })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}, 15_000);

test("removes tokens, addresses and key paths from messages but keeps the cause", () => {
  const url = "https://deploy:geheimes token@git.example/hr.git";
  const secrets = { ...source, url, pushUrl: url + "?key=push-token", sshKeyFile: "/run/secrets/hr key" };
  expect(redact(`fatal: unable to access '${url}/': Could not resolve host: git.example`, secrets)).toBe(
    "fatal: unable to access '<hidden>/': Could not resolve host: git.example",
  );
  expect(redact(`error: failed to push some refs to '${secrets.pushUrl}'`, secrets)).toBe(
    "error: failed to push some refs to '<hidden>'",
  );
  expect(redact("remote: see https://other:token@git.example/login", secrets)).toBe("remote: see <hidden>");
  expect(redact('Load key "/run/secrets/hr key": invalid, copy: /tmp/hr/deploy-key', secrets)).toBe(
    'Load key "<hidden>": invalid, copy: <hidden>',
  );
  const tokenUser = { ...source, url: "https://t0ken%2Fuser:x-oauth-basic@git.example/hr.git" };
  expect(redact("remote: Access denied for user 't0ken/user'", tokenUser)).toBe(
    "remote: Access denied for user '<hidden>'",
  );
  const cause = "Unknown group hr in templates/vertraege/access.json";
  expect(redact(cause, secrets)).toBe(cause);
});

test("a failed load keeps and throws only the cleaned cause", async () => {
  const failing = { ...source, url: "git@git.example:hr.git", sshKeyFile: "/run/secrets/hr-key" };
  const error = await loadTemplateRepo(failing, dir).then(String, (cause: Error) => Bun.inspect(cause));
  expect(error).toContain("no such file or directory");
  expect(error).not.toContain("hr-key");
  expect(loadErrors.get("hr")).toStartWith("ENOENT: no such file or directory");
  expect(loadErrors.get("hr")).not.toContain("hr-key");
});
