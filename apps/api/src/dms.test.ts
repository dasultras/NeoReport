import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { groupMember, localGroup } from "@neoreport/shared/db/schema";
import { DmsNotFoundError } from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { demoSource } from "./test-source";
import { loadTemplateRepo, render } from "./templates";

const url = new URL(parseEnv(process.env).DATABASE_URL);
const admin = createDatabase(url.href);
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const workDir = await mkdtemp(join(tmpdir(), "neoreport-dms-"));
await admin.$client.query(`CREATE DATABASE ${databaseName}`);
url.pathname = `/${databaseName}`;
Object.assign(process.env, {
  DATABASE_URL: url.href,
  DMS_ADAPTER: "paperless",
  PAPERLESS_URL: "https://paperless.invalid",
  PAPERLESS_TOKEN: "test",
});
const { database } = await import("./db");
const { app, batchDms } = await import("./app");
const { auth } = await import("./auth");
const adapter = batchDms!;
let cookie: string;
let denied: string;
let payload: Record<string, unknown>;

async function signIn(name: string) {
  const { internalAdapter, authCookies, secret } = await auth.$context;
  const user = await internalAdapter.createUser(
    { name, email: `${name}@example.test` },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  const { token } = await internalAdapter.createSession(user.id);
  const signed = `${token}.${await makeSignature(token, secret)}`;
  return { userId: user.id, cookie: `${authCookies.sessionToken.name}=${encodeURIComponent(signed)}` };
}

beforeAll(async () => {
  await migrateDatabase(database);
  const writer = await signIn("writer");
  cookie = writer.cookie;
  denied = (await signIn("other")).cookie;
  const [group] = await database.insert(localGroup).values({ key: "hr", name: "Personal" }).returning();
  await database.insert(groupMember).values({ groupId: group!.id, userId: writer.userId });

  const repo = await loadTemplateRepo(demoSource, workDir);
  repo.access.clear();
  repo.access.set("templates/rechnung/access.json", { hr: ["use"] });
  payload = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
  const pdf = await render(repo, repo.templates.get("rechnung")!, payload);
  adapter.getDocumentPdf = async (_, id) => {
    if (id !== "42") throw new DmsNotFoundError("missing");
    return pdf;
  };
  adapter.getContext = async (_, objectId) => ({
    objectId,
    href: "https://paperless.invalid/private",
    properties: { Kundennummer: "K-1", private: "secret" },
  });
}, 60_000);

afterAll(async () => {
  await database.$client.end();
  await admin.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await admin.$client.end();
  await rm(workDir, { recursive: true, force: true });
});

const objects = "/api/v1/dms/objects";

test("envelope requires use on the embedded template and hides denied documents like missing ones", async () => {
  const allowed = await app.request(`${objects}/42/envelope`, { headers: { cookie } });
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toMatchObject({ templateRepoId: "demo", templateId: "rechnung" });
  const headers = { cookie: denied };
  const missing = await app.request(`${objects}/43/envelope`, { headers });
  const forbidden = await app.request(`${objects}/42/envelope`, { headers });
  expect(missing.status).toBe(404);
  expect(forbidden.status).toBe(404);
  expect(await forbidden.json()).toEqual(await missing.json());
});

test("Paperless prefill exposes only the object ID and mapped fields", async () => {
  const path = `${objects}/42/prefill?templateRepoId=demo&templateId=rechnung`;
  expect((await app.request(path, { headers: { cookie: denied } })).status).toBe(404);
  const result = await app.request(path, { headers: { cookie } });
  expect(await result.json()).toEqual({ context: { objectId: "42" }, payload: { kunde: { kundennummer: "K-1" } } });
});
