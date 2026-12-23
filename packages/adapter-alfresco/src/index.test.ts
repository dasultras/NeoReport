import { afterAll, afterEach, expect, test } from "bun:test";
import {
  DmsConflictError,
  DmsPermissionError,
  DmsPartialWriteError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  type DmsStoreRequest,
} from "@neoreport/shared/dms";
import { createAlfrescoAdapter } from "./index";

const parentId = "bd8f1283-3e84-4585-aafc-12da26db760f";
const objectId = "8c37b5b7-b96f-49ef-817e-9808bf2309f9";
const renderId = "6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11";
const headers = new Headers({ cookie: "session=test" });
const nodes = "/alfresco/api/-default-/public/alfresco/versions/1/nodes";
const path = `${nodes}/${objectId}`;
const properties = {
  "nr:customer": "Example GmbH",
  "nr:templateRepoId": "demo",
  "nr:templateId": "invoice",
  "nr:invoiceNumber": "1234",
};
const create: DmsStoreRequest = {
  templateRepoId: "demo",
  templateId: "invoice",
  schema: {
    properties: {
      costCenter: { "x-dms-property": "nr:costCenter" },
      customerNumber: { "x-dms-property": { write: "nr:customerNumber" } },
    },
  },
  renderId,
  parentId,
  target: "create",
  fileName: "invoice.pdf",
  pdf: await new Blob(["%PDF-1.7"]).arrayBuffer(),
  properties: { "nr:customer": "Example GmbH", "nr:invoiceNumber": "1234" },
};
const version: DmsStoreRequest = { ...create, target: "version", objectId, expectedVersion: "1.0" };
const folder = {
  id: parentId,
  name: "Example",
  isFolder: true,
  isFile: false,
  isLocked: false,
  allowableOperations: ["create"],
  aspectNames: ["nr:customerFolder"],
  properties: { "nr:customer": "Example GmbH", "cm:categories": ["A", "B"] },
};
const file = {
  ...folder,
  id: objectId,
  parentId,
  name: create.fileName,
  isFolder: false,
  isFile: true,
  allowableOperations: ["update"],
  aspectNames: ["nr:managed", "cm:versionable", "cm:titled"],
  properties: { "cm:versionLabel": "1.0", "nr:templateRepoId": "demo", "nr:templateId": "invoice" },
};
const updated = { ...file, properties: { ...properties, "cm:versionLabel": "2.0", "nr:renderId": renderId } };

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    requests.push({ method: request.method, url: request.url, headers: request.headers });
    const route = `${request.method} ${new URL(request.url).pathname}`;
    return routes[route]?.(request) ?? new Response(null, { status: 404 });
  },
});
afterAll(() => server.stop());
const requests: Pick<Request, "method" | "url" | "headers">[] = [];
const routes: Record<string, (request: Request) => Response | Promise<Response>> = {};
const adapter = createAlfrescoAdapter({
  baseUrl: `${server.url}alfresco/`,
  appUrl: server.url.href,
  accessToken: async (incoming) => (incoming.get("cookie") === "session=test" ? "writer" : ""),
});
afterEach(() => {
  requests.length = 0;
  for (const key of Object.keys(routes)) delete routes[key];
});

test("reads QName properties, permissions and locks as the current user", async () => {
  routes[`GET ${nodes}/${parentId}`] = () => Response.json({ entry: folder });
  const result = await adapter.getContext(headers, parentId);
  expect(result).toMatchObject({
    objectId: parentId,
    isFolder: true,
    managed: false,
    canWrite: true,
    properties: folder.properties,
    href: `${server.url}#/repository/${parentId}`,
  });
  const [request] = requests;
  expect(request?.headers.get("authorization")).toBe("Bearer writer");
  expect(request?.headers.has("cookie")).toBeFalse();
  expect(request?.url).toContain("allowableOperations");
  expect(request?.url).toContain("isLocked");
  routes[`GET ${path}`] = () => Response.json({ entry: { ...file, isLocked: true } });
  expect(await adapter.getContext(headers, objectId)).toMatchObject({
    versionId: "1.0",
    managed: true,
    template: { templateRepoId: "demo", templateId: "invoice" },
    canWrite: false,
  });
  expect(await adapter.getReceipt(headers, objectId)).toEqual({
    objectId,
    fileName: file.name,
    versionId: "1.0",
    href: `${server.url}#/repository/${parentId}/(viewer:view/${objectId})`,
  });
});

test("a file without the managed aspect cannot claim a template through tags", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: { ...file, aspectNames: [] } });
  expect((await adapter.getContext(headers, objectId)).template).toBeUndefined();
});

test("downloads the requested PDF version and rejects invalid path segments", async () => {
  routes[`GET ${path}/versions/1.2/content`] = () =>
    new Response(create.pdf, { headers: { "Content-Type": "application/pdf" } });
  expect(await adapter.getDocumentPdf(headers, objectId, { versionId: "1.2" })).toEqual(create.pdf);
  await expect(adapter.getDocumentPdf(headers, objectId, { versionId: "../other" })).rejects.toThrow(DmsNotFoundError);
  await expect(adapter.getContext(headers, "../people")).rejects.toThrow(DmsNotFoundError);
  expect(requests).toHaveLength(1);
});

test.each([
  [401, DmsSessionExpiredError],
  [403, DmsPermissionError],
  [404, DmsNotFoundError],
  [409, DmsConflictError],
] as const)("maps Alfresco status %i", async (status, error) => {
  routes[`GET ${path}`] = () => new Response(null, { status });
  await expect(adapter.getContext(headers, objectId)).rejects.toThrow(error);
});

test("creates a managed versioned PDF with its metadata and render tag in one upload", async () => {
  routes[`GET ${nodes}/${parentId}`] = () => Response.json({ entry: folder });
  let form: Awaited<ReturnType<Request["formData"]>> | undefined;
  routes[`POST ${nodes}/${parentId}/children`] = async (request) => {
    form = await request.formData();
    return Response.json({ entry: file }, { status: 201 });
  };
  const mapped = { ...create.properties, "nr:templateId": "other" };
  expect(await adapter.store(headers, { ...create, properties: mapped })).toMatchObject({
    objectId,
    versionId: "1.0",
    fileName: file.name,
    href: `${server.url}#/repository/${parentId}/(viewer:view/${objectId})`,
  });
  expect(form?.get("filedata")).toBeInstanceOf(File);
  expect(form?.get("aspectNames")).toBe("nr:managed");
  expect(form?.get("nr:renderId")).toBe(renderId);
  expect(form?.get("nr:invoiceNumber")).toBe("1234");
  expect(form?.get("nr:templateRepoId")).toBe("demo");
  expect(form?.get("nr:templateId")).toBe("invoice");
  expect(form?.get("overwrite")).not.toBe("true");
});

test("recovers a create before indexing by matching the existing render tag", async () => {
  routes[`GET ${nodes}/${parentId}`] = (request) =>
    Response.json({
      entry: new URL(request.url).searchParams.get("relativePath") === "invoice.pdf" ? updated : folder,
    });
  routes[`POST ${nodes}/${parentId}/children`] = () => new Response(null, { status: 409 });
  expect(await adapter.store(headers, create)).toMatchObject({ objectId, versionId: "2.0" });
  expect(requests.filter(({ method }) => method === "POST")).toHaveLength(1);
});

test("checks indexed render tags against current node properties", async () => {
  let search: unknown;
  routes["POST /alfresco/api/-default-/public/search/versions/1/search"] = async (request) => {
    search = await request.json();
    return Response.json({ list: { entries: [{ entry: { id: objectId } }] } });
  };
  routes[`GET ${path}`] = () => Response.json({ entry: updated });
  expect(await adapter.findByUniqueTag(headers, renderId)).toMatchObject({ objectId, versionId: "2.0" });
  expect(search).toMatchObject({ query: { language: "afts", query: `=nr:renderId:"${renderId}"` } });
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  expect(await adapter.findByUniqueTag(headers, renderId)).toBeUndefined();
});

test("prevents templates from overwriting the render tag or system properties", async () => {
  await Promise.all(
    ["nr:renderId", "cm:owner"].map(async (property) => {
      await expect(adapter.store(headers, { ...create, properties: { [property]: "other" } })).rejects.toThrow(
        DmsValidationError,
      );
    }),
  );
  expect(requests).toHaveLength(0);
});

test.each([
  [{ isLocked: true }, DmsConflictError],
  [{ allowableOperations: [] }, DmsPermissionError],
  [{ aspectNames: ["cm:versionable"] }, DmsConflictError],
  [{ properties: { ...file.properties, "nr:templateRepoId": "other" } }, DmsConflictError],
  [{ properties: { ...file.properties, "nr:templateId": "other" } }, DmsConflictError],
] as const)("refuses incompatible version targets %j before taking a lock", async (change, error) => {
  routes[`GET ${path}`] = () => Response.json({ entry: { ...file, ...change } });
  await expect(adapter.store(headers, version)).rejects.toThrow(error);
  expect(requests.every(({ method }) => method === "GET")).toBeTrue();
});

test("rechecks the version under lock and releases the lock on conflict", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  routes[`POST ${path}/lock`] = () =>
    Response.json({ entry: { ...updated, properties: { ...file.properties, "cm:versionLabel": "2.0" } } });
  routes[`GET ${path}/versions/2.0`] = () => Response.json({ entry: { versionComment: "Other" } });
  routes[`POST ${path}/unlock`] = () => Response.json({ entry: file });
  await expect(adapter.store(headers, version)).rejects.toThrow(DmsConflictError);
  expect(requests.at(-1)?.url).toContain("/unlock");
  expect(requests.some(({ method }) => method === "PUT")).toBeFalse();
});

test("retries only metadata after a partial version write and preserves unrelated aspects", async () => {
  let current = file;
  let comment: string | null = null;
  routes[`GET ${path}`] = () => Response.json({ entry: current });
  routes[`POST ${path}/lock`] = () => Response.json({ entry: current });
  routes[`POST ${path}/unlock`] = () => Response.json({ entry: current });
  routes[`PUT ${path}/content`] = (request) => {
    comment = new URL(request.url).searchParams.get("comment");
    current = { ...file, properties: { ...file.properties, "cm:versionLabel": "2.0" } };
    return Response.json({ entry: current });
  };
  routes[`GET ${path}/versions/2.0`] = () => Response.json({ entry: { versionComment: comment } });
  routes[`PUT ${path}`] = () => new Response(null, { status: 500 });
  await expect(adapter.store(headers, version)).rejects.toThrow(DmsPartialWriteError);
  expect(requests.at(-1)?.url).toContain("/unlock");
  let metadata: unknown;
  routes[`PUT ${path}`] = async (request) => {
    metadata = await request.json();
    current = updated;
    return Response.json({ entry: current });
  };
  expect(await adapter.store(headers, version)).toMatchObject({ objectId, versionId: "2.0" });
  expect(metadata).toEqual({ properties: { ...properties, "nr:renderId": renderId, "nr:costCenter": null } });
  expect(requests.filter(({ url }) => url.includes("/content"))).toHaveLength(1);
});

test("uses a stable alternative name without overwriting an unrelated file", async () => {
  routes[`GET ${nodes}/${parentId}`] = (request) =>
    Response.json({ entry: new URL(request.url).searchParams.has("relativePath") ? file : folder });
  const names: unknown[] = [];
  routes[`POST ${nodes}/${parentId}/children`] = async (request) => {
    const form = await request.formData();
    names.push(form.get("name"));
    return names.length === 1 ? new Response(null, { status: 409 }) : Response.json({ entry: updated });
  };
  await adapter.store(headers, create);
  expect(names).toEqual(["invoice.pdf", "invoice-6f9c2f4e.pdf"]);
});

test("refuses a second write to the same document while acquiring the lock", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  routes[`POST ${path}/lock`] = () => new Response(null, { status: 409 });
  const first = adapter.store(headers, version);
  await expect(adapter.store(headers, version)).rejects.toThrow(DmsConflictError);
  await expect(first).rejects.toThrow(DmsConflictError);
  expect(requests.filter(({ method }) => method === "POST")).toHaveLength(1);
});

test("refuses the write if the managed aspect was removed while locking", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  routes[`POST ${path}/lock`] = () => Response.json({ entry: { ...file, aspectNames: ["cm:versionable"] } });
  routes[`POST ${path}/unlock`] = () => Response.json({ entry: file });
  await expect(adapter.store(headers, version)).rejects.toThrow(DmsConflictError);
  expect(requests.at(-1)?.url).toContain("/unlock");
  expect(requests.some(({ method }) => method === "PUT")).toBeFalse();
});

test("releases a successful lock even when its response is unreadable", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  routes[`POST ${path}/lock`] = () => new Response("broken");
  routes[`POST ${path}/unlock`] = () => Response.json({ entry: file });
  await expect(adapter.store(headers, version)).rejects.toThrow();
  expect(requests.at(-1)?.url).toContain("/unlock");
  expect(requests.some(({ method }) => method === "PUT")).toBeFalse();
});

test("reports the completed PDF write when the response body is unreadable", async () => {
  routes[`GET ${path}`] = () => Response.json({ entry: file });
  routes[`POST ${path}/lock`] = () => Response.json({ entry: file });
  routes[`PUT ${path}/content`] = () => new Response("broken");
  routes[`POST ${path}/unlock`] = () => Response.json({ entry: file });
  await expect(adapter.store(headers, version)).rejects.toThrow(DmsPartialWriteError);
  expect(requests.at(-1)?.url).toContain("/unlock");
});
