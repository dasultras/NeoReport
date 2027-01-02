import { cloneDemo } from "./test-source";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import { type AppDatabase, createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { localGroup, groupMember, render as renders, user } from "@neoreport/shared/db/schema";
import { type DmsAdapter, type DmsStoreRequest, DmsUploadUnknownError } from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { eq, sql } from "drizzle-orm";
import { type Db, type Job, PgBoss, fromDrizzle } from "pg-boss";
import { batchRoutes, runBatchItem, startBatchWorker } from "./batch";
import type { PublishRenderEvent, RenderEvent } from "./events";
import { PdfTooLargeError, type PdfStore, createPdfStore } from "./pdf-store";
import { provisionMembership, type Role } from "./membership";
import type { AppEnv } from "./rbac";
import { type TemplateRepo, loadTemplateRepo, templateRepos } from "./templates";

type Row = typeof renders.$inferSelect;

let workDir: string;
let repo: TemplateRepo;
let example: Record<string, unknown>;
let pdfs: PdfStore;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-batch-"));
  pdfs = createPdfStore({ PDF_STORAGE_DIR: join(workDir, "pdfs"), PDF_RETENTION_DAYS: 7, PDF_MAX_MIB: 1 });
  repo = await loadTemplateRepo(await cloneDemo(join(workDir, "source")), join(workDir, "repo"));
  repo.access.clear();
  repo.access.set("access.json", { hr: ["use"] });
  example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
}, 60_000);

afterAll(() => rm(workDir, { recursive: true, force: true }));

const untouched = new Proxy({} as never, {
  get: (_, key) => {
    throw new Error(`unexpected access to ${String(key)}`);
  },
});

function fakeDatabase(row: Row | undefined) {
  const updates: Partial<Row>[] = [];
  const decisions: unknown[] = [];
  const database = {
    select: (fields?: unknown) => ({
      from: () => (fields ? queryResult([{ key: "hr", role: "member" }]) : { where: async () => (row ? [row] : []) }),
    }),
    insert: () => ({ values: (rows: unknown[]) => decisions.push(...rows) }),
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: () => ({
          returning: async () => {
            updates.push(values);
            return [{}];
          },
        }),
      }),
    }),
    transaction: (run: (tx: unknown) => unknown) => run(database),
  };
  return { database: database as unknown as AppDatabase, updates, decisions };
}

function queryResult(rows: unknown[]) {
  const query = Promise.resolve(rows);
  const chain = () => query;
  return Object.assign(query, { from: chain, innerJoin: chain, where: chain, groupBy: chain, orderBy: chain });
}

function readOnlyDatabase(...results: unknown[][]) {
  return { select: () => queryResult(results.shift() ?? []) } as unknown as AppDatabase;
}

function fakeDms(stored?: { objectId: string; versionId?: string }) {
  const calls: string[] = [];
  const requests: DmsStoreRequest[] = [];
  const dms = {
    name: "fake",
    findByUniqueTag: async (_headers: Headers, renderId: string) => {
      calls.push(`find:${renderId}`);
      return stored;
    },
    store: async (_headers: Headers, request: DmsStoreRequest) => {
      calls.push(`store:${request.renderId}`);
      requests.push(request);
      return { objectId: "42", versionId: "1" };
    },
  } as unknown as DmsAdapter;
  return { dms, calls, requests };
}

type Invalid = { error: string; details: { index: number; property?: string; message?: string }[] };

function renderRow(overrides: Partial<Row>): Row {
  return {
    id: crypto.randomUUID(),
    userId: "alice",
    apiKeyId: null,
    batchId: crypto.randomUUID(),
    templateRepoId: "demo",
    templateId: "rechnung",
    commitSha: "0".repeat(40),
    fileName: "rechnung-1.pdf",
    target: "download",
    status: "pending",
    error: null,
    dms: null,
    bindingId: null,
    dmsRepositoryId: null,
    dmsParentId: null,
    dmsObjectId: null,
    dmsVersionId: null,
    dmsOperationHash: null,
    dmsWarnings: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function routes(database: AppDatabase = untouched, dms?: DmsAdapter, boss: PgBoss = untouched, role: Role = "member") {
  const app = new OpenAPIHono<AppEnv>();
  app.use(async (c, next) => {
    const now = new Date();
    c.set("user", {
      id: role === "admin" ? "admin" : "alice",
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    c.set("templateGroups", new Set(["hr"]));
    c.set("membership", { role, organization: { id: "fixture", name: "NeoReport", slug: "neoreport" } });
    await next();
  });
  return app.route("/", batchRoutes({ boss, database, dms, pdfs }));
}

function client(dms?: DmsAdapter, database?: AppDatabase) {
  const app = routes(database, dms);
  return (body: unknown) =>
    app.request("/api/v1/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
}

async function expire(renderId: string) {
  const time = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(join(workDir, "pdfs", `${renderId}.pdf`), time, time);
}

describe("POST /api/v1/batches validates every item before anything is stored", () => {
  test("unknown template", async () => {
    const response = await client()({ templateRepoId: "demo", templateId: "nope", items: [{ payload: example }] });

    expect(response.status).toBe(404);
  });

  test("a configured repository that is not loaded asks for a retry, an unknown one does not", async () => {
    const batch = { templateRepoId: "demo", templateId: "rechnung", items: [{ payload: example }] };
    templateRepos.delete("demo");
    try {
      expect((await client(undefined, readOnlyDatabase([repo.source]))(batch)).status).toBe(503);
      expect((await client(undefined, readOnlyDatabase([]))(batch)).status).toBe(404);
    } finally {
      templateRepos.set("demo", repo);
    }
  });

  test("DMS target without configured DMS", async () => {
    const response = await client()({
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "create",
      items: [{ payload: example }],
    });

    expect(response.status).toBe(404);
  });

  test("invalid item payload names the item index", async () => {
    const response = await client(fakeDms().dms)({
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "create",
      items: [{ payload: example }, { payload: { kunde: {} } }],
    });

    expect(response.status).toBe(422);
    const body = (await response.json()) as Invalid;
    expect(body.error).toBe("Invalid payload");
    expect(body.details).toContainEqual({
      index: 1,
      property: ".kunde.name",
      message: "must have required property 'name'",
    });
    expect(body.details.every(({ index }) => index === 1)).toBe(true);
  });

  test("item payload over the 100 KiB CLI limit", async () => {
    const response = await client()({
      templateRepoId: "demo",
      templateId: "rechnung",
      items: [{ payload: example }, { payload: { ...example, filler: "x".repeat(100 * 1024) } }],
    });

    expect(response.status).toBe(422);
    expect(((await response.json()) as Invalid).details).toEqual([
      { index: 1, message: "Payload larger than 100 KiB" },
    ]);
  });

  test("unsafe file names and empty batches are rejected", async () => {
    const post = client();

    expect((await post({ templateRepoId: "demo", templateId: "rechnung", items: [] })).status).toBe(400);
    expect(
      (
        await post({
          templateRepoId: "demo",
          templateId: "rechnung",
          items: [{ fileName: "../x.pdf", payload: example }],
        })
      ).status,
    ).toBe(400);
  });
});

describe("batch worker", () => {
  test("download stores a PDF/A-3b in the shared PDF store", async () => {
    const row = renderRow({});
    const { database, updates, decisions } = fakeDatabase(row);

    await runBatchItem({ database, pdfs }, { renderId: row.id, payload: example });

    expect(updates).toEqual([{ status: "succeeded", error: null, commitSha: repo.commitSha }]);
    expect(decisions).toMatchObject([
      {
        actorId: "alice",
        channel: "system",
        action: "template.access",
        decision: { repository: "demo", commit: repo.commitSha, rule: "access.json", reason: "granted" },
      },
    ]);
    const pdf = await pdfs.read(row.id);
    expect(await extractEnvelope(pdf!)).toMatchObject({ manifest: { templateRepoId: "demo", templateId: "rechnung" } });
  }, 30_000);

  test("accepts jobs during the first template load but runs them only afterwards", async () => {
    const workers: ((jobs: unknown[]) => Promise<unknown>)[] = [];
    const boss = {
      createQueue: async () => undefined,
      updateQueue: async () => undefined,
      work: async (_queue: string, _options: unknown, run: (typeof workers)[number]) => workers.push(run),
    } as unknown as PgBoss;
    const ready = Promise.withResolvers<void>();
    const row = renderRow({});
    const { database } = fakeDatabase(row);
    templateRepos.delete("demo");
    try {
      await startBatchWorker({ boss, database, pdfs, templatesReady: ready.promise });
      const run = workers[0]!([{ id: row.id, data: { renderId: row.id, payload: example } }]);
      await Bun.sleep(20);
      templateRepos.set("demo", repo);
      ready.resolve();
      expect(await run).toEqual([{ id: row.id, status: "completed" }]);
    } finally {
      templateRepos.set("demo", repo);
    }
  });

  test("a PDF larger than the storage limit skips automatic retries", async () => {
    const row = renderRow({});
    const { database, updates } = fakeDatabase(row);
    const full = {
      ...pdfs,
      write: async () => {
        throw new PdfTooLargeError("PDF exceeds the PDF storage limit");
      },
    };
    type Run = (jobs: Pick<Job<Parameters<typeof runBatchItem>[1]>, "id" | "data">[]) => Promise<unknown>;
    const workers: Run[] = [];
    const boss = {
      createQueue: async () => undefined,
      updateQueue: async () => undefined,
      work: async (
        _queue: string,
        optionsOrRun: { perJobResults?: boolean; transactional?: boolean } | Run,
        run?: Run,
      ) => {
        const handler = typeof optionsOrRun === "function" ? optionsOrRun : run;
        if (handler) workers.push(handler);
      },
    } as unknown as PgBoss;
    await startBatchWorker({ boss, database, pdfs: full });

    await expect(workers[0]!([{ id: row.id, data: { renderId: row.id, payload: example } }])).resolves.toEqual([
      { id: row.id, status: "deadletter", output: expect.any(PdfTooLargeError) },
    ]);
    expect(updates).toEqual([{ error: "PDF exceeds the PDF storage limit", dmsObjectId: null }]);
  }, 30_000);

  test("skips renders that are missing or already succeeded", async () => {
    const missing = fakeDatabase(undefined);
    await runBatchItem({ database: missing.database, pdfs }, { renderId: "x", payload: example });
    const done = fakeDatabase(renderRow({ status: "succeeded" }));
    await runBatchItem({ database: done.database, pdfs }, { renderId: "x", payload: example });

    expect([...missing.updates, ...done.updates]).toEqual([]);
  });

  test("create stores the PDF with mapped DMS properties, including x-internal fields", async () => {
    const template = repo.templates.get("rechnung")!;
    const schema = structuredClone(template.schema);
    const properties = schema.properties as Record<string, { properties: Record<string, object> }>;
    properties.rechnung!.properties.nummer = { ...properties.rechnung!.properties.nummer, "x-dms-property": "title" };
    properties.rechnung!.properties.kostenstelle = {
      ...properties.rechnung!.properties.kostenstelle,
      "x-dms-property": "Kostenstelle",
    };
    const original = template.schema;
    template.schema = schema;
    const row = renderRow({ target: "create", dms: "fake", dmsRepositoryId: "R1", dmsParentId: "P1" });
    const { database, updates } = fakeDatabase(row);
    const { dms, calls, requests } = fakeDms();
    try {
      await runBatchItem({ database, dms, pdfs }, { renderId: row.id, payload: example });
    } finally {
      template.schema = original;
    }

    expect(calls).toEqual([`find:${row.id}`, `store:${row.id}`]);
    expect(requests[0]).toMatchObject({
      renderId: row.id,
      target: "create",
      fileName: row.fileName,
      repositoryId: "R1",
      parentId: "P1",
      properties: { title: "RE-2026-0042", Kostenstelle: "4711" },
    });
    expect(updates.at(-1)).toEqual({
      status: "succeeded",
      error: null,
      commitSha: repo.commitSha,
      dmsObjectId: "42",
      dmsVersionId: "1",
    });
  }, 30_000);

  test("create recovers a document stored by an earlier attempt without storing it again", async () => {
    const row = renderRow({ target: "create", dms: "fake", status: "pending" });
    const { database, updates } = fakeDatabase(row);
    const { dms, calls } = fakeDms({ objectId: "7" });

    await runBatchItem({ database, dms, pdfs }, { renderId: row.id, payload: example });

    expect(calls).toEqual([`find:${row.id}`]);
    expect(updates).toEqual([{ status: "succeeded", error: null, dmsObjectId: "7", dmsVersionId: undefined }]);
  });

  test("a failed attempt records its error while pg-boss decides whether to retry", async () => {
    const row = renderRow({ target: "create", dms: "fake" });
    const { database, updates } = fakeDatabase(row);
    await expect(runBatchItem({ database, pdfs }, { renderId: row.id, payload: example })).rejects.toThrow(
      "No DMS configured",
    );

    expect(updates).toEqual([{ error: "No DMS configured", dmsObjectId: null }]);
  });
});

function succeededItem(id: string) {
  return {
    id,
    fileName: "rechnung-1.pdf",
    status: "succeeded",
    error: null,
    dmsObjectId: null,
    dmsVersionId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("batch PDF downloads", () => {
  const batchId = crypto.randomUUID();
  const summary = {
    batchId,
    templateRepoId: "demo",
    templateId: "rechnung",
    target: "download",
    dms: null,
    total: 3,
    pending: 0,
    succeeded: 3,
    failed: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  test("serve the stored bytes privately to the owner", async () => {
    const renderId = crypto.randomUUID();
    const bytes = new TextEncoder().encode("%PDF-batch");
    await pdfs.write(renderId, bytes.buffer);
    const database = readOnlyDatabase([
      { id: renderId, templateRepoId: "demo", templateId: "rechnung", fileName: "Hofmann Bau.pdf" },
    ]);

    const response = await routes(database).request(`/api/v1/batches/${batchId}/items/${renderId}/pdf`);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''Hofmann%20Bau.pdf");
  });

  test("return 404 for an expired PDF even though the render succeeded", async () => {
    const renderId = crypto.randomUUID();
    await pdfs.write(renderId, new TextEncoder().encode("%PDF-old").buffer);
    await expire(renderId);
    const database = readOnlyDatabase([
      { id: renderId, templateRepoId: "demo", templateId: "rechnung", fileName: "rechnung-1.pdf" },
    ]);

    const response = await routes(database).request(`/api/v1/batches/${batchId}/items/${renderId}/pdf`);

    expect(response.status).toBe(404);
  });

  test("ask for a retry only while a configured template repository is not loaded", async () => {
    const renderId = crypto.randomUUID();
    await pdfs.write(renderId, new TextEncoder().encode("%PDF-batch").buffer);
    const row = { id: renderId, templateRepoId: "demo", templateId: "rechnung", fileName: "rechnung-1.pdf" };
    const status = async (...configured: unknown[]) =>
      (await routes(readOnlyDatabase([row], configured)).request(`/api/v1/batches/${batchId}/items/${renderId}/pdf`))
        .status;
    try {
      templateRepos.delete("demo");
      expect(await status(repo.source)).toBe(503);
      expect(await status()).toBe(404);
      templateRepos.set("demo", { ...repo, access: new Map() });
      expect(await status(repo.source)).toBe(404);
    } finally {
      templateRepos.set("demo", repo);
    }
  });

  test("batch detail marks evicted and expired PDFs as unavailable", async () => {
    const [stored, evicted, expired] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await pdfs.write(stored, new TextEncoder().encode("%PDF-1").buffer);
    await pdfs.write(expired, new TextEncoder().encode("%PDF-3").buffer);
    await expire(expired);
    const database = readOnlyDatabase(
      [summary],
      [succeededItem(stored), succeededItem(evicted), succeededItem(expired)],
    );

    const response = await routes(database).request(`/api/v1/batches/${batchId}`);

    expect(response.status).toBe(200);
    const { items } = (await response.json()) as { items: { id: string; status: string; pdfAvailable: boolean }[] };
    expect(items.map(({ id, status, pdfAvailable }) => ({ id, status, pdfAvailable }))).toEqual([
      { id: stored, status: "succeeded", pdfAvailable: true },
      { id: evicted, status: "succeeded", pdfAvailable: false },
      { id: expired, status: "succeeded", pdfAvailable: false },
    ]);
  });
});

describe("admin batches", () => {
  const queue = "batch-render";
  const base = "/api/v1/admin/batches";
  const adminUrl = parseEnv(process.env).DATABASE_URL;
  const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const databaseUrl = Object.assign(new URL(adminUrl), { pathname: `/${databaseName}` }).href;
  const admin = createDatabase(adminUrl);
  const database = createDatabase(databaseUrl);
  const boss = new PgBoss(databaseUrl);

  beforeAll(async () => {
    await admin.$client.query(`CREATE DATABASE ${databaseName}`);
    await migrateDatabase(database);
    await database.insert(user).values([
      { id: "alice", name: "Alice", email: "alice@example.test" },
      { id: "admin", name: "Admin", email: "admin@example.test" },
    ]);
    await provisionMembership(database, "alice");
    const [group] = await database.insert(localGroup).values({ key: "hr", name: "Personal" }).returning();
    await database.insert(groupMember).values({ userId: "alice", groupId: group!.id });
    await boss.start();
    await boss.createQueue(queue);
  });

  afterAll(async () => {
    await boss.stop();
    await database.$client.end();
    await admin.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    await admin.$client.end();
  });

  test("sees another user's batches with operational metadata only", async () => {
    const batchId = crypto.randomUUID();
    const row = renderRow({
      batchId,
      fileName: "private-recipient.pdf",
      error: "private-error",
      dmsRepositoryId: "private-repository",
      dmsObjectId: "private-document",
    });
    await database.insert(renders).values([row, renderRow({ batchId: null })]);
    const app = routes(database, undefined, boss, "admin");
    const expected = {
      batchId,
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "download",
      dms: null,
      total: 1,
      pending: 1,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };

    const list = await app.request(base);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([expected]);
    const detail = await app.request(`${base}/${batchId}`);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toEqual({
      ...expected,
      items: [{ id: row.id, status: "pending", createdAt: expected.createdAt, updatedAt: expected.updatedAt }],
    });
    expect((await app.request(`/api/v1/batches/${batchId}`)).status).toBe(404);
    expect((await routes().request(`${base}/${batchId}`)).status).toBe(403);
  });

  test("cancels queued items while active work finishes and only admins can resume cancellations", async () => {
    const batchId = crypto.randomUUID();
    const active = renderRow({ batchId });
    const waiting = renderRow({ batchId });
    const backingOff = renderRow({ batchId, error: "temporary error" });
    const failed = renderRow({ batchId, status: "failed", error: "terminal error" });
    await database.insert(renders).values([active, waiting, backingOff, failed]);
    await boss.send(queue, { renderId: active.id, payload: example }, { id: active.id });
    const [claimed] = await boss.fetch<Parameters<typeof runBatchItem>[1]>(queue);
    expect(claimed?.id).toBe(active.id);
    await boss.send(queue, { renderId: waiting.id }, { id: waiting.id });
    await boss.send(queue, { renderId: backingOff.id }, { id: backingOff.id, retryDelay: 60, retryLimit: 1 });
    await boss.fail(queue, backingOff.id);
    await boss.send(queue, { renderId: failed.id }, { id: failed.id, retryLimit: 0 });
    await boss.fail(queue, failed.id);
    const app = routes(database, undefined, boss, "admin");

    const cancelled = await app.request(`${base}/${batchId}/cancel`, { method: "POST" });
    expect(cancelled.status).toBe(202);
    expect(await cancelled.json()).toEqual({ batchId, cancelled: 2 });
    expect(new Map((await boss.findJobs(queue)).map(({ id, state }) => [id, state]))).toEqual(
      new Map([
        [active.id, "active"],
        [waiting.id, "cancelled"],
        [backingOff.id, "cancelled"],
        [failed.id, "failed"],
      ]),
    );
    expect(await (await app.request(`${base}/${batchId}`)).json()).toMatchObject({
      pending: 1,
      failed: 1,
      cancelled: 2,
    });
    await runBatchItem({ database, pdfs }, claimed!.data);
    expect((await boss.complete(queue, claimed!)).affected).toBe(1);

    const owner = routes(database, undefined, boss);
    const ownerRetry = await owner.request(`/api/v1/batches/${batchId}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ renderId: waiting.id }),
    });
    expect(await ownerRetry.json()).toEqual({ batchId, retried: 0 });
    const removed = await database.delete(groupMember).where(eq(groupMember.userId, "alice")).returning();
    const denied = await app.request(`${base}/${batchId}/retry`, { method: "POST" });
    expect(await denied.json()).toEqual({ batchId, retried: 0 });
    await database.insert(groupMember).values(removed);
    const retry = await app.request(`${base}/${batchId}/retry`, { method: "POST" });
    expect(retry.status).toBe(202);
    expect(await retry.json()).toEqual({ batchId, retried: 3 });
    expect(new Map((await boss.findJobs(queue)).map(({ id, state }) => [id, state]))).toEqual(
      new Map([
        [active.id, "completed"],
        [waiting.id, "created"],
        [backingOff.id, "created"],
        [failed.id, "retry"],
      ]),
    );
    const items = await database.select().from(renders).where(eq(renders.batchId, batchId));
    expect(new Map(items.map(({ id, status, error }) => [id, { status, error }]))).toEqual(
      new Map([
        [active.id, { status: "succeeded", error: null }],
        [waiting.id, { status: "pending", error: null }],
        [backingOff.id, { status: "pending", error: null }],
        [failed.id, { status: "pending", error: null }],
      ]),
    );
  }, 30_000);

  test("a slow Paperless gets one document per recipient, however often the item is retried", async () => {
    const row = renderRow({ target: "create", dms: "fake" });
    await database.insert(renders).values(row);
    let uploads = 0;
    let waits = 0;
    const { dms } = fakeDms();
    dms.store = async (_headers, _request, accepted) => {
      uploads++;
      await accepted?.("task-1");
      throw new Error("Task not finished in time");
    };
    dms.waitForDocument = async (taskId) => {
      waits++;
      if (taskId !== "task-1" || waits === 1) throw new Error("Task not finished in time");
      return { objectId: "42" };
    };
    const attempt = () => runBatchItem({ database, dms, pdfs }, { renderId: row.id, payload: example });

    await expect(attempt()).rejects.toThrow("Task not finished in time");
    const detail = await routes(database).request(`/api/v1/batches/${row.batchId}`);
    expect(await detail.json()).toMatchObject({ pending: 1, items: [{ dmsObjectId: null }] });
    await expect(attempt()).rejects.toThrow("Task not finished in time");
    await attempt();

    expect(uploads).toBe(1);
    expect((await database.select().from(renders).where(eq(renders.id, row.id)))[0]).toMatchObject({
      status: "succeeded",
      dmsObjectId: "42",
    });
  }, 30_000);

  test.each([
    [0, 1],
    [3, 2],
  ])("a manual retry %d minutes after an unconfirmed upload makes %d uploads in total", async (minutes, expected) => {
    const row = renderRow({ target: "create", dms: "fake" });
    await database.insert(renders).values(row);
    let uploads = 0;
    const { dms } = fakeDms();
    const attempt = () => runBatchItem({ database, dms, pdfs }, { renderId: row.id, payload: example });
    dms.store = async () => {
      uploads++;
      // WHY: after a restart, a new process picks up the item whose upload the old one never finished
      if (uploads === 1) await expect(attempt()).rejects.toThrow(DmsUploadUnknownError);
      throw new DmsUploadUnknownError("Gateway Timeout");
    };
    await expect(attempt()).rejects.toThrow("Gateway Timeout");
    await boss.send(queue, { renderId: row.id }, { id: row.id, retryLimit: 0 });
    await boss.fail(queue, row.id);
    const updatedAt = new Date(Date.now() - minutes * 60_000);
    await database.update(renders).set({ status: "failed", updatedAt }).where(eq(renders.id, row.id));

    const retry = await routes(database, undefined, boss).request(`/api/v1/batches/${row.batchId}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(await retry.json()).toEqual({ batchId: row.batchId, retried: 1 });
    await expect(attempt()).rejects.toThrow(DmsUploadUnknownError);
    expect(uploads).toBe(expected);
  });

  test("the same batchId queues one batch and reveals nothing to others", async () => {
    const batchId = crypto.randomUUID();
    const post = (app: ReturnType<typeof routes>, fileName: string) =>
      app.request("/api/v1/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId,
          templateRepoId: "demo",
          templateId: "rechnung",
          items: [{ fileName, payload: example }],
        }),
      });
    const owner = routes(database, undefined, boss);

    const responses = await Promise.all([post(owner, "a.pdf"), post(owner, "a.pdf"), post(owner, "a.pdf")]);
    expect(responses.map(({ status }) => status)).toEqual([202, 202, 202]);
    const [first, ...repeated] = await Promise.all(responses.map((response) => response.json()));
    expect(first).toMatchObject({ batchId, total: 1 });
    expect(repeated).toEqual([first, first]);
    expect((await post(owner, "b.pdf")).status).toBe(404);
    expect((await post(routes(database, undefined, boss, "admin"), "a.pdf")).status).toBe(404);
    expect(await database.$count(renders, eq(renders.batchId, batchId))).toBe(1);
  });

  test("commits the final status together with its event", async () => {
    const outbox = "render-events";
    await boss.createQueue(outbox);
    const events = async () => (await boss.findJobs<RenderEvent>(outbox)).map(({ data }) => data);
    const status = async (id: string) =>
      (await database.select({ status: renders.status }).from(renders).where(eq(renders.id, id)))[0]?.status;
    const publishEvent: PublishRenderEvent = (event, db) => boss.send(outbox, event, { db });
    const batchId = crypto.randomUUID();
    const printed = renderRow({ batchId });
    const broken = renderRow({ batchId, fileName: "rechnung-2.pdf" });
    await database.insert(renders).values([printed, broken]);
    const crash: PublishRenderEvent = async (event, db) => {
      await publishEvent(event, db);
      throw new Error("crash before commit");
    };

    const job = { renderId: printed.id, payload: example };
    await expect(runBatchItem({ database, pdfs, publishEvent: crash }, job)).rejects.toThrow("crash before commit");
    expect(await status(printed.id)).toBe("pending");
    expect(await events()).toEqual([]);

    await runBatchItem({ database, pdfs, publishEvent }, job);
    const event = { batchId, templateRepoId: "demo", templateId: "rechnung" };
    const succeeded = { ...event, renderId: printed.id, status: "succeeded" as const, fileName: "rechnung-1.pdf" };
    expect(await status(printed.id)).toBe("succeeded");
    expect(await events()).toEqual([succeeded]);

    const workers: ((jobs: unknown[], tx: Db) => Promise<void>)[] = [];
    const recorder = {
      createQueue: async () => undefined,
      updateQueue: async () => undefined,
      work: async (_queue: string, _options: unknown, run: (typeof workers)[number]) => workers.push(run),
    } as unknown as PgBoss;
    await startBatchWorker({ boss: recorder, database, pdfs, publishEvent });
    const bury = () =>
      database.transaction((tx) => workers[1]!([{ data: { renderId: broken.id } }], fromDrizzle(tx, sql)));
    await bury();
    await bury();
    expect(await status(broken.id)).toBe("failed");
    expect(await events()).toHaveLength(2);
    expect(await events()).toContainEqual({
      ...event,
      renderId: broken.id,
      status: "failed",
      fileName: "rechnung-2.pdf",
    });
  }, 30_000);
});
