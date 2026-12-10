import { describe, expect, test } from "bun:test";
import { app } from "./app";

describe("HTTP API", () => {
  test("GET /health reports liveness", async () => {
    const response = await app.request("/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("GET /api/v1/me requires a session", async () => {
    expect((await app.request("/api/v1/me")).status).toBe(401);
  });

  test("GET /api/openapi.json documents the routes", async () => {
    const response = await app.request("/api/openapi.json");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      paths: { "/health": expect.any(Object), "/api/v1/me": expect.any(Object) },
    });
  });

  test("unknown API routes return JSON 404", async () => {
    const response = await app.request("/api/unknown");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
  });
});
