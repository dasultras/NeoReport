import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PaperlessTaskFailedError, PaperlessUploadUnknownError } from "@neoreport/adapter-paperless";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { groupMember, localGroup, render as renders } from "@neoreport/shared/db/schema";
import { DmsNotFoundError } from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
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

function store(renderId: string, fileName?: string) {
  return app.request("/api/v1/dms/store", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ templateRepoId: "demo", templateId: "rechnung", payload, renderId, fileName }),
  });
}

test("a lost Paperless response can be retried during and after upload without duplicating it", async () => {
  const renderId = crypto.randomUUID();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let uploads = 0;
  adapter.findByUniqueTag = async () => undefined;
  adapter.store = async () => {
    uploads++;
    started.resolve();
    if (uploads === 1) await release.promise;
    return { objectId: "42" };
  };
  const first = store(renderId);
  try {
    await Promise.race([started.promise, first]);
    const retry = await store(renderId);
    expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ renderId, reason: "in-progress" });
  } finally {
    release.resolve();
  }
  expect((await first).status).toBe(201);
  expect((await store(renderId, "different.pdf")).status).toBe(404);
  const replay = await store(renderId);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ renderId, objectId: "42" });
  expect(uploads).toBe(1);
});

test("Paperless retries a failed upload and recovers a stale pending render by tag", async () => {
  const renderId = crypto.randomUUID();
  adapter.findByUniqueTag = async () => undefined;
  adapter.store = async () => {
    throw new Error("Upload rejected");
  };
  expect((await store(renderId)).status).toBe(502);
  adapter.store = async () => ({ objectId: "45" });
  expect((await store(renderId)).status).toBe(201);
  await database
    .update(renders)
    .set({
      status: "pending",
      dmsObjectId: null,
      updatedAt: sql`now() - interval '1 hour'`,
    })
    .where(eq(renders.id, renderId));
  adapter.findByUniqueTag = async () => ({ objectId: "45" });
  const recovered = await store(renderId);
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({ renderId, objectId: "45" });
});

test("an upload with an unknown outcome is not repeated while Paperless may still process it", async () => {
  const renderId = crypto.randomUUID();
  let uploads = 0;
  adapter.findByUniqueTag = async () => undefined;
  adapter.store = async () => {
    uploads++;
    throw new PaperlessUploadUnknownError("Gateway Timeout");
  };
  const responses = [await store(renderId), await store(renderId)];
  expect(responses.map(({ status }) => status)).toEqual([409, 409]);
  expect(uploads).toBe(1);
  adapter.findByUniqueTag = async () => ({ objectId: "48" });
  expect((await store(renderId)).status).toBe(200);
});

test("a late failure keeps the task of the request that took over", async () => {
  const renderId = crypto.randomUUID();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  adapter.findByUniqueTag = async () => undefined;
  adapter.taskResult = async () => undefined;
  adapter.store = async () => {
    started.resolve();
    await release.promise;
    throw new Error("Upload rejected");
  };
  const first = store(renderId);
  await Promise.race([started.promise, first]);
  await database
    .update(renders)
    .set({ updatedAt: sql`now() - interval '1 hour'` })
    .where(eq(renders.id, renderId));
  let uploads = 0;
  adapter.store = async (_, _request, accepted) => {
    uploads++;
    await accepted?.("task-2");
    throw new Error("Polling interrupted");
  };
  expect((await store(renderId)).status).toBe(409);
  release.resolve();
  expect((await first).status).toBe(502);
  expect((await store(renderId)).status).toBe(409);
  expect(uploads).toBe(1);
});

test("a polling interruption resumes the accepted Paperless task even after the render lease expires", async () => {
  const renderId = crypto.randomUUID();
  let uploads = 0;
  adapter.findByUniqueTag = async () => undefined;
  adapter.store = async (_, _request, accepted) => {
    uploads++;
    await accepted?.("task-1");
    throw new Error("Polling interrupted");
  };
  expect((await store(renderId)).status).toBe(409);
  await database
    .update(renders)
    .set({ updatedAt: sql`now() - interval '1 hour'` })
    .where(eq(renders.id, renderId));
  adapter.taskResult = async () => undefined;
  expect((await store(renderId)).status).toBe(409);
  adapter.taskResult = async (id) => (id === "task-1" ? { objectId: "46" } : undefined);
  const replay = await store(renderId);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ renderId, objectId: "46" });
  expect(uploads).toBe(1);
});

test("an abandoned render without a Paperless task or tag can be claimed only once", async () => {
  const renderId = crypto.randomUUID();
  adapter.findByUniqueTag = async () => undefined;
  adapter.store = async (_, _request, accepted) => {
    await accepted?.("failed-task");
    throw new PaperlessTaskFailedError("Rejected");
  };
  expect((await store(renderId)).status).toBe(502);
  await database
    .update(renders)
    .set({ status: "pending", updatedAt: sql`now() - interval '1 hour'` })
    .where(eq(renders.id, renderId));
  let uploads = 0;
  adapter.store = async () => {
    uploads++;
    return { objectId: "47" };
  };
  const responses = await Promise.all([store(renderId), store(renderId)]);
  expect(responses.map(({ status }) => status)).toContain(201);
  expect(uploads).toBe(1);
});
