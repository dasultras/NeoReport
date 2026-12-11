import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import type { render as renders } from "@neoreport/shared/db/schema";
import type { DmsAdapter, DmsStoreRequest } from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { extractEnvelope } from "@neoreport/shared/envelope";
import type { Job, PgBoss } from "pg-boss";
import { batchRoutes, runBatchItem, startBatchWorker } from "./batch";
import { PdfTooLargeError, type PdfStore, createPdfStore } from "./pdf-store";
import type { AppEnv } from "./rbac";
import { type TemplateRepo, loadTemplateRepo } from "./templates";

type Row = typeof renders.$inferSelect;

let workDir: string;
let repo: TemplateRepo;
let example: Record<string, unknown>;
let pdfs: PdfStore;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-batch-"));
  pdfs = createPdfStore({ PDF_STORAGE_DIR: join(workDir, "pdfs"), PDF_RETENTION_DAYS: 7, PDF_MAX_MIB: 1 });
  repo = await loadTemplateRepo(parseEnv({}), join(workDir, "repo"));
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
  const database = {
    select: () => ({ from: () => ({ where: async () => (row ? [row] : []) }) }),
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: async () => {
          updates.push(values);
        },
      }),
    }),
  } as unknown as AppDatabase;
  return { database, updates };
}

function queryResult(rows: unknown[]) {
  const query = Promise.resolve(rows);
  const chain = () => query;
  return Object.assign(query, { from: chain, where: chain, groupBy: chain, orderBy: chain });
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
    batchId: crypto.randomUUID(),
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

function routes(database: AppDatabase = untouched, dms?: DmsAdapter) {
  const app = new OpenAPIHono<AppEnv>();
  app.use(async (c, next) => {
    const now = new Date();
    c.set("user", {
      id: "alice",
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    c.set("membership", { role: "member", organization: { id: "fixture", name: "NeoReport", slug: "neoreport" } });
    await next();
  });
  return app.route("/", batchRoutes({ boss: untouched as PgBoss, database, dms, pdfs }));
}

function client(dms?: DmsAdapter) {
  const app = routes(untouched, dms);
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
    const response = await client()({ templateId: "nope", items: [{ payload: example }] });

    expect(response.status).toBe(404);
  });

  test("DMS target without configured DMS", async () => {
    const response = await client()({ templateId: "rechnung", target: "create", items: [{ payload: example }] });

    expect(response.status).toBe(404);
  });

  test("invalid item payload names the item index", async () => {
    const response = await client(fakeDms().dms)({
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
      message: "must have required property 'Firma oder Name'",
    });
    expect(body.details.every(({ index }) => index === 1)).toBe(true);
  });

  test("item payload over the 100 KiB CLI limit", async () => {
    const response = await client()({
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

    expect((await post({ templateId: "rechnung", items: [] })).status).toBe(400);
    expect((await post({ templateId: "rechnung", items: [{ fileName: "../x.pdf", payload: example }] })).status).toBe(
      400,
    );
  });
});

describe("batch worker", () => {
  test("download stores a PDF/A-3b in the shared PDF store", async () => {
    const row = renderRow({});
    const { database, updates } = fakeDatabase(row);

    await runBatchItem({ database, pdfs }, { renderId: row.id, payload: example });

    expect(updates).toEqual([{ status: "succeeded", error: null, commitSha: repo.commitSha }]);
    const pdf = await pdfs.read(row.id);
    expect(await extractEnvelope(pdf!)).toMatchObject({ manifest: { templateId: "rechnung" } });
  }, 30_000);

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
    expect(updates).toEqual([{ error: "PDF exceeds the PDF storage limit" }]);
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
    expect(updates).toEqual([
      { status: "succeeded", error: null, commitSha: repo.commitSha, dmsObjectId: "42", dmsVersionId: "1" },
    ]);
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

    expect(updates).toEqual([{ error: "No DMS configured" }]);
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
    const database = readOnlyDatabase([{ id: renderId, fileName: "Hofmann Bau.pdf" }]);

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
    const database = readOnlyDatabase([{ id: renderId, fileName: "rechnung-1.pdf" }]);

    const response = await routes(database).request(`/api/v1/batches/${batchId}/items/${renderId}/pdf`);

    expect(response.status).toBe(404);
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
