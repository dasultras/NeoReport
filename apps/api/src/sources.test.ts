import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { localGroup, templateRepository } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { $ } from "bun";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const ownerDatabase = createDatabase(databaseUrl.href);
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
let workDir: string;
let database: typeof import("./db").database;
let sources: typeof import("./sources");

beforeAll(async () => {
  await ownerDatabase.$client.query(`CREATE DATABASE ${databaseName}`);
  databaseUrl.pathname = `/${databaseName}`;
  process.env.DATABASE_URL = databaseUrl.href;
  process.env.TEMPLATE_REPOSITORIES = "[]";
  workDir = await mkdtemp(join(tmpdir(), "neoreport-sources-"));
  ({ database } = await import("./db"));
  await migrateDatabase(database);
  sources = await import("./sources");
}, 30_000);

afterAll(async () => {
  await database?.$client.end();
  await ownerDatabase.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await ownerDatabase.$client.end();
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

test("retries a failed repository until it loads and shows administrators the current reason", async () => {
  const remote = join(workDir, "hr");
  const source = { id: "hr", name: "Personal", url: pathToFileURL(remote).href, branch: "main" };
  await database.insert(templateRepository).values(source);
  const retry = async () => {
    await sources.loadMissingSources();
    return sources.templateAdminStatus(source, new Set(["hr"]));
  };

  expect((await retry()).error).toStartWith("git clone failed: fatal: ");

  await $`git init --quiet -b main ${remote}`;
  await Bun.write(join(remote, "access.json"), '{"grants":{"hr":["use"]}}');
  await Bun.write(join(remote, "templates/brief/main.typ"), "Brief");
  await Bun.write(join(remote, "templates/brief/schema.json"), '{"x-template-id":"brief"}');
  await $`git -C ${remote} add .`;
  await $`git -C ${remote} -c user.name=Test -c user.email=test@example.test commit -qm fixture`;
  expect((await retry()).error).toBe("Unknown group hr in access.json");

  await database.insert(localGroup).values({ key: "hr", name: "Personal" });
  expect(await retry()).toMatchObject({ error: undefined, templates: [{ id: "brief" }] });
});

test("does not start a second attempt while the first one is still running", async () => {
  const connected = Promise.withResolvers<void>();
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {}, open: () => connected.resolve() },
  });
  const url = `http://127.0.0.1:${server.port}/slow.git`;
  await database.insert(templateRepository).values({ id: "slow", name: "Langsam", url, branch: "main" });
  const first = sources.loadMissingSources();
  try {
    await connected.promise;
    await sources.loadMissingSources();
  } finally {
    server.stop(true);
    await first;
  }
});
