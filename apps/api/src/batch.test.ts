import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { AppDatabase } from "@neoreport/shared/db";
import type { render as renders } from "@neoreport/shared/db/schema";
import type { DmsAdapter, DmsStoreRequest } from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { extractEnvelope } from "@neoreport/shared/envelope";
import type { PgBoss } from "pg-boss";
import { batchPdfPath, batchRoutes, runBatchItem } from "./batch";
import { type TemplateRepo, loadTemplateRepo } from "./templates";

type Row = typeof renders.$inferSelect;

let workDir: string;
let repo: TemplateRepo;
let example: Record<string, unknown>;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-batch-"));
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
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function client(dms?: DmsAdapter) {
  const app = new OpenAPIHono<{ Variables: { user: { id: string } } }>();
  app.use(async (c, next) => {
    c.set("user", { id: "alice" });
    await next();
  });
  app.route("/", batchRoutes({ boss: untouched as PgBoss, database: untouched, dms, batchDir: workDir }));
  return (body: unknown) =>
    app.request("/api/v1/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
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
  test("download renders a PDF/A-3b into the batch directory", async () => {
    const batchId = crypto.randomUUID();
    const row = renderRow({ batchId });
    const { database, updates } = fakeDatabase(row);

    await runBatchItem({ database, batchDir: workDir }, { renderId: row.id, payload: example }, false);

    expect(updates).toEqual([{ status: "succeeded", error: null, commitSha: repo.commitSha }]);
    const pdf = await Bun.file(batchPdfPath(workDir, batchId, row.id)).arrayBuffer();
    expect(await extractEnvelope(pdf)).toMatchObject({ manifest: { templateId: "rechnung" } });
  }, 30_000);

  test("skips renders that are missing or already succeeded", async () => {
    const missing = fakeDatabase(undefined);
    await runBatchItem({ database: missing.database, batchDir: workDir }, { renderId: "x", payload: example }, false);
    const done = fakeDatabase(renderRow({ status: "succeeded" }));
    await runBatchItem({ database: done.database, batchDir: workDir }, { renderId: "x", payload: example }, false);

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
      await runBatchItem({ database, dms, batchDir: workDir }, { renderId: row.id, payload: example }, false);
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

    await runBatchItem({ database, dms, batchDir: workDir }, { renderId: row.id, payload: example }, false);

    expect(calls).toEqual([`find:${row.id}`]);
    expect(updates).toEqual([{ status: "succeeded", error: null, dmsObjectId: "7", dmsVersionId: undefined }]);
  });

  test("a failure keeps the render pending for pg-boss retries and marks it failed on the last attempt", async () => {
    const row = renderRow({ target: "create", dms: "fake" });
    const { database, updates } = fakeDatabase(row);
    const run = (finalAttempt: boolean) =>
      runBatchItem({ database, batchDir: workDir }, { renderId: row.id, payload: example }, finalAttempt);

    await expect(run(false)).rejects.toThrow("No DMS configured");
    await expect(run(true)).rejects.toThrow("No DMS configured");

    expect(updates).toEqual([
      { status: "pending", error: "No DMS configured" },
      { status: "failed", error: "No DMS configured" },
    ]);
  });
});
