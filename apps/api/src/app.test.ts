import { describe, expect, test } from "bun:test";
import { app } from "./app";

describe("HTTP API", () => {
  test("GET /health reports liveness", async () => {
    const response = await app.request("/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test.each([
    ["GET", "/api/v1/me"],
    ["GET", "/api/v1/templates"],
    ["GET", "/api/v1/templates/demo/rechnung"],
    ["GET", "/api/v1/templates/demo/rechnung/schema"],
    ["POST", "/api/v1/render"],
    ["GET", "/api/v1/fonts/demo"],
    ["GET", "/api/v1/repo/demo/rechnung/templates/rechnung/main.typ"],
    ["GET", "/api/v1/renders/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11"],
    ["GET", "/api/v1/renders/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11/pdf"],
    ["GET", "/api/v1/dms/status"],
    ["GET", "/api/v1/dms/objects/42/prefill?templateRepoId=demo&templateId=rechnung"],
    ["GET", "/api/v1/dms/objects/42/envelope"],
    ["POST", "/api/v1/dms/store"],
    ["POST", "/api/v1/batches"],
    ["GET", "/api/v1/batches"],
    ["GET", "/api/v1/batches/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11"],
    ["POST", "/api/v1/batches/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11/retry"],
    ["GET", "/api/v1/batches/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11/items/6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11/pdf"],
    ["GET", "/api/v1/admin/templates"],
    ["POST", "/api/v1/admin/templates/{templateRepoId}/sync"],
    ["GET", "/api/v1/dms/dvelop/client?repoId=r&docId=d"],
    ["POST", "/api/v1/dms/dvelop/r/documents"],
    ["GET", "/api/v1/admin/dvelop/r/installation-test"],
  ])("%s %s requires a session", async (method, path) => {
    expect((await app.request(path, { method })).status).toBe(401);
  });

  test("GET /api/openapi.json documents the routes", async () => {
    const response = await app.request("/api/openapi.json");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      paths: {
        "/health": expect.any(Object),
        "/api/v1/me": expect.any(Object),
        "/api/v1/templates": expect.any(Object),
        "/api/v1/templates/{templateRepoId}/{templateId}": expect.any(Object),
        "/api/v1/templates/{templateRepoId}/{templateId}/schema": expect.any(Object),
        "/api/v1/render": expect.any(Object),
        "/api/v1/fonts/{templateRepoId}": expect.any(Object),
        "/api/v1/renders/{renderId}": expect.any(Object),
        "/api/v1/renders/{renderId}/pdf": expect.any(Object),
        "/api/v1/dms/status": expect.any(Object),
        "/api/v1/dms/objects/{objectId}/prefill": expect.any(Object),
        "/api/v1/dms/objects/{objectId}/envelope": expect.any(Object),
        "/api/v1/dms/store": expect.any(Object),
        "/api/v1/batches": expect.any(Object),
        "/api/v1/batches/{batchId}": expect.any(Object),
        "/api/v1/batches/{batchId}/retry": expect.any(Object),
        "/api/v1/batches/{batchId}/items/{renderId}/pdf": expect.any(Object),
        "/api/v1/dms/dvelop/client": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/objects/{docId}/templates": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/objects/{docId}/prefill": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/objects/{docId}/envelope": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/objects/{docId}/link": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/valid-values/{propertyRef}": expect.any(Object),
        "/api/v1/dms/dvelop/{repoId}/documents": expect.any(Object),
        "/api/v1/admin/dvelop/{repoId}/installation-test": expect.any(Object),
        "/api/v1/admin/dvelop/{repoId}/extensions": expect.any(Object),
        "/api/v1/admin/templates": expect.any(Object),
        "/api/v1/admin/templates/{templateRepoId}/sync": expect.any(Object),
        "/api/webhooks/git/{templateRepoId}": expect.any(Object),
      },
    });
  });

  test("rejects a webhook for a repository without a webhook secret", async () => {
    expect((await app.request("/api/webhooks/git/demo", { method: "POST", body: "{}" })).status).toBe(404);
  });

  test("unknown API routes return JSON 404", async () => {
    const response = await app.request("/api/unknown");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
  });
});
