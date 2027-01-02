import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import * as alfresco from "@neoreport/adapter-alfresco";
import { auditEvent, render as renders } from "@neoreport/shared/db/schema";
import {
  DmsConflictError,
  DmsPermissionError,
  DmsPartialWriteError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
} from "@neoreport/shared/dms";
import { eq } from "drizzle-orm";
import { setupDms } from "./test-dms";

const baseUrl = "https://alfresco.invalid";
Object.assign(process.env, { DMS_ADAPTER: "alfresco", ALFRESCO_URL: baseUrl, ALFRESCO_APP_URL: baseUrl });
const adapter = alfresco.createAlfrescoAdapter({ baseUrl, appUrl: baseUrl, accessToken: async () => "test" });
const factory = spyOn(alfresco, "createAlfrescoAdapter").mockReturnValue(adapter);
afterAll(() => factory.mockRestore());
const { database, app, cookie, denied, payload, pdf } = await setupDms();
const template = { templateRepoId: "demo", templateId: "rechnung" };
const objectId = crypto.randomUUID();
const parentId = crypto.randomUUID();
const fileName = "invoice.pdf";
const receipt = { objectId, fileName, versionId: "2.0", href: baseUrl };
const version = { target: "version", objectId, expectedVersion: "1.0" };
const launch = `/api/v1/dms/alfresco/${objectId}`;
const objects = "/api/v1/dms/objects";
const prefill = (id: string) => `${objects}/${id}/prefill?${new URLSearchParams(template)}`;
const envelope = `${objects}/${objectId}/envelope?versionId=1.0`;
const folder = { objectId: parentId, name: "Customer", isFolder: true, canWrite: true };
const file = { objectId, name: fileName, versionId: "1.0", isFolder: false, canWrite: true };

beforeEach(() => {
  adapter.getContext = async (_, id): Promise<alfresco.AlfrescoContext> => {
    if (id === parentId) return { ...folder, locked: false, managed: false, properties: { Kundennummer: "K-1" } };
    if (id !== objectId) throw new DmsNotFoundError("missing");
    return {
      ...file,
      locked: false,
      managed: true,
      template,
      href: baseUrl,
      properties: {
        Kundennummer: "K-2",
        Kostenstelle: "9000",
      },
    };
  };
  adapter.getDocumentPdf = async (_, id, { versionId }) => {
    if (id !== objectId || versionId !== "1.0") throw new DmsNotFoundError("missing");
    return pdf;
  };
  adapter.getReceipt = async () => ({ ...receipt, versionId: "3.0" });
  adapter.findByUniqueTag = async () => undefined;
});

function get(path: string, session = cookie) {
  return app.request(path, { headers: { cookie: session } });
}

function store(renderId: string, target: typeof version | { parentId: string } = { parentId }) {
  return app.request("/api/v1/dms/store", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ ...template, payload, renderId, fileName, ...target }),
  });
}

test("launch and prefill distinguish folders from managed documents and restore only internal fields from metadata", async () => {
  expect(await (await get(`/api/v1/dms/alfresco/${parentId}`)).json()).toEqual({ name: folder.name, isFolder: true });
  expect(await (await get(launch)).json()).toEqual({ name: fileName, isFolder: false, ...template });
  expect(await (await get(prefill(parentId))).json()).toEqual({
    context: folder,
    payload: { kunde: { kundennummer: "K-1" } },
  });
  expect(await (await get(prefill(objectId))).json()).toMatchObject({
    context: file,
    payload: { kunde: payload.kunde, rechnung: { kostenstelle: "9000" } },
  });
  expect(await (await get(envelope)).json()).toMatchObject({
    ...template,
    versionId: "1.0",
    payload: { kunde: payload.kunde },
  });
});

test("a file without a matching template cannot supply prefill data", async () => {
  adapter.getContext = async () => ({
    ...file,
    locked: false,
    managed: false,
    properties: { Kundennummer: "private" },
  });
  expect((await get(launch)).status).toBe(404);
  expect((await get(prefill(objectId))).status).toBe(404);
  adapter.getContext = async () => ({
    ...file,
    locked: false,
    managed: true,
    template: { ...template, templateId: "other" },
    properties: {},
  });
  expect((await get(prefill(objectId))).status).toBe(404);
});

test("launch, prefill and envelope hide documents without template access", async () => {
  const missing = crypto.randomUUID();
  await Promise.all(
    [launch, prefill(objectId), envelope].map(async (path) => {
      const response = await get(path, denied);
      const absent = await get(path.replace(objectId, missing), denied);
      expect(response.status).toBe(404);
      expect(absent.status).toBe(404);
      expect(await response.text()).toBe(await absent.text());
    }),
  );
  const access = await database.query.auditEvent.findMany({ where: eq(auditEvent.action, "template.access") });
  expect(access.some(({ outcome }) => outcome === "failed")).toBeTrue();
});

test("create returns the receipt and audits the render", async () => {
  const renderId = crypto.randomUUID();
  adapter.store = async (_, request) => {
    expect(request).toMatchObject({ ...template, target: "create", parentId, renderId, fileName });
    return receipt;
  };
  const saved = await store(renderId);
  expect(saved.status).toBe(201);
  expect(await saved.json()).toEqual({ renderId, ...receipt });
  expect(await database.query.auditEvent.findFirst({ where: eq(auditEvent.objectId, renderId) })).toMatchObject({
    action: "dms.store",
    outcome: "succeeded",
    channel: "browser",
  });
});

test("create recovers by tag before success and replays the original version afterwards", async () => {
  const renderId = crypto.randomUUID();
  let writes = 0;
  adapter.store = async () => {
    writes++;
    throw new Error("Lost response");
  };
  const failed = await store(renderId);
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({ error: "Lost response", renderId });
  adapter.findByUniqueTag = async () => {
    throw new DmsNotFoundError("search unavailable");
  };
  const lookup = await store(renderId);
  expect(lookup.status).toBe(502);
  expect(await lookup.json()).toEqual({ error: "search unavailable", renderId });
  adapter.findByUniqueTag = async (_, id) => (id === renderId ? receipt : undefined);
  const recovered = await store(renderId);
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toEqual({ renderId, ...receipt });
  adapter.findByUniqueTag = async () => undefined;
  const replay = await store(renderId);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({ renderId, ...receipt });
  expect(writes).toBe(1);
});

test("a partial version keeps both IDs and can finish with the same render ID", async () => {
  const renderId = crypto.randomUUID();
  adapter.store = async () => {
    throw new DmsPartialWriteError(
      receipt,
      "Alfresco saved the PDF but did not complete the update",
      new Error("metadata"),
    );
  };
  const partial = await store(renderId, version);
  expect(partial.status).toBe(502);
  expect(await partial.json()).toEqual({
    renderId,
    partial: true,
    error: "Alfresco saved the PDF but did not complete the update",
  });
  expect(await database.query.render.findFirst({ where: eq(renders.id, renderId) })).toMatchObject({
    status: "failed",
    dmsObjectId: objectId,
    dmsVersionId: "2.0",
  });
  adapter.store = async (_, request) => {
    expect(request).toMatchObject({ ...version, renderId, schema: { properties: { kunde: {} } } });
    return receipt;
  };
  const saved = await store(renderId, version);
  expect(saved.status).toBe(201);
  expect(await saved.json()).toEqual({ renderId, ...receipt });
  const events = await database.query.auditEvent.findMany({ where: eq(auditEvent.objectId, renderId) });
  expect(events.map(({ action, outcome }) => [action, outcome])).toContainEqual(["dms.version", "failed"]);
  expect(events.map(({ action, outcome }) => [action, outcome])).toContainEqual(["dms.version", "succeeded"]);
});

test.each([
  [new DmsPermissionError(), 403],
  [new DmsSessionExpiredError(baseUrl), 401],
  [new DmsNotFoundError("missing"), 404],
] as const)("maps %s across all routes", async (error, status) => {
  const fail = async () => {
    throw error;
  };
  adapter.getContext = adapter.getDocumentPdf = adapter.store = fail;
  const responses = [
    await get(launch),
    await get(prefill(objectId)),
    await get(envelope),
    await store(crypto.randomUUID()),
  ];
  for (const response of responses) {
    expect(response.status).toBe(status);
    expect(response.headers.get("X-NeoReport-Login")).toBe(status === 401 ? "dms" : null);
  }
  const bodies = await Promise.all(responses.map((response) => response.text()));
  if (status !== 404) return expect(bodies).toEqual(["", "", "", ""]);
  expect(bodies).toEqual([
    "",
    '{"error":"missing"}',
    '{"error":"Unknown DMS object"}',
    '{"error":"Unknown DMS object"}',
  ]);
});

test("store reports conflicts with render ID and validation failures with field details", async () => {
  const renderId = crypto.randomUUID();
  adapter.store = async () => {
    throw new DmsConflictError("locked");
  };
  const conflict = await store(renderId, version);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: "locked", renderId });
  const details = [{ property: "nr:customer", message: "invalid" }];
  adapter.store = async () => {
    throw new DmsValidationError(details);
  };
  const invalid = await store(crypto.randomUUID());
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toEqual({ error: "Invalid DMS properties", details });
});

test("replaying a deleted document returns 404 without recreating it", async () => {
  const renderId = crypto.randomUUID();
  let writes = 0;
  adapter.store = async () => {
    writes++;
    return receipt;
  };
  expect((await store(renderId)).status).toBe(201);
  adapter.getReceipt = async () => {
    throw new DmsNotFoundError("missing");
  };
  const replay = await store(renderId);
  expect(replay.status).toBe(404);
  expect(await replay.json()).toEqual({ error: "missing", renderId });
  expect(writes).toBe(1);
});
