import { afterAll, beforeAll, expect, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { AccessDecision } from "@neoreport/shared/access";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { auditEvent } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { AccessGroups } from "./template-access";
import { auditAccess, pruneAudit, writeAudit } from "./audit";
import { adminAuditRoutes } from "./admin-audit";
import type { AppEnv } from "./rbac";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const ownerDatabase = createDatabase(databaseUrl.href);
databaseUrl.pathname = `/${databaseName}`;
const database = createDatabase(databaseUrl.href);
const auditPath = "/api/v1/admin/audit";
const app = new OpenAPIHono<AppEnv>();

app.use(async (c, next) => {
  c.set("membership", {
    role: c.req.header("X-Test-Role") === "member" ? "member" : "admin",
    organization: { id: "test", name: "NeoReport", slug: "neoreport" },
  });
  await next();
});

beforeAll(async () => {
  await ownerDatabase.$client.query(`CREATE DATABASE ${databaseName}`);
  await migrateDatabase(database);
  app.route("/", adminAuditRoutes(database));

  const entry = {
    actorId: "Agent_42",
    action: "dms.store",
    channel: "api",
    outcome: "succeeded",
    createdAt: new Date("2026-01-03T00:00:00.000Z"),
  } as const;
  await database.insert(auditEvent).values([
    { ...entry, objectId: "older" },
    { ...entry, objectId: "latest", createdAt: new Date("2026-01-04T00:00:00.000Z") },
    { ...entry, actorId: "Agentx42", objectId: "wildcard" },
    { ...entry, channel: "browser", objectId: "other-channel" },
    { ...entry, action: "dms.version", objectId: "other-action" },
    { ...entry, createdAt: new Date("2026-01-01T00:00:00.000Z"), objectId: "before-since" },
    ...Array.from({ length: 100 }, (_, index) => ({
      ...entry,
      actorId: null,
      action: "repo.sync" as const,
      objectId: `fixture-${index}`,
    })),
  ]);
  await writeAudit(database, {
    actorId: null,
    action: "repo.sync",
    channel: "api",
    outcome: "failed",
    objectId: '=1+2;"fixture"',
  });
});

afterAll(async () => {
  await database.$client.end();
  await ownerDatabase.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await ownerDatabase.$client.end();
});

test("audit filters precede pagination and the total covers every matching event", async () => {
  const query = "since=2026-01-02T00%3A00%3A00Z&q=agent_42&action=dms.store&channel=api&offset=1&limit=1";
  const response = await app.request(`${auditPath}?${query}`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    total: 2,
    entries: [
      {
        id: expect.any(String),
        actorId: "Agent_42",
        action: "dms.store",
        channel: "api",
        outcome: "succeeded",
        objectId: "older",
        decision: null,
        createdAt: "2026-01-03T00:00:00.000Z",
      },
    ],
  });
});

test("members cannot read or export the audit log", async () => {
  const headers = { "X-Test-Role": "member" };
  expect((await app.request(auditPath, { headers })).status).toBe(403);
  expect((await app.request(`${auditPath}.csv`, { headers })).status).toBe(403);
});

test("CSV includes all matching events across pages and escapes formula-like IDs", async () => {
  const response = await app.request(`${auditPath}.csv?action=repo.sync&channel=api`);

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
  const csv = await response.text();
  expect(csv.trimEnd().split("\r\n")).toHaveLength(102);
  expect(csv).toContain(`"'=1+2;""fixture"""`);
  expect(new Set(csv.match(/"fixture-\d+"/g)).size).toBe(100);
  expect(csv).not.toContain(`"other-channel"`);
});

test("retention keeps entries indefinitely at zero and removes only expired entries with a day limit", async () => {
  await database.insert(auditEvent).values({
    action: "render",
    channel: "system",
    outcome: "succeeded",
    objectId: "retention-fixture",
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
  });
  await writeAudit(database, {
    action: "render",
    actorId: null,
    channel: "system",
    outcome: "succeeded",
    objectId: "retention-fixture-fresh",
  });
  const search = `${auditPath}?q=retention-fixture`;
  await pruneAudit(database, 0);
  expect(await (await app.request(search)).json()).toMatchObject({ total: 2 });
  await pruneAudit(database, 1);
  expect(await (await app.request(search)).json()).toMatchObject({
    total: 1,
    entries: [{ objectId: "retention-fixture-fresh" }],
  });
});

test("access decisions retain the effective rule, group sources and exact revision in UI search and export", async () => {
  const groups = new AccessGroups();
  const decision: AccessDecision = {
    repository: "personal",
    commit: "f".repeat(40),
    action: "use",
    folder: "contracts",
    rule: "access.json",
    reason: "granted",
    sources: { hr: ["manual", "oidc"] },
  };
  groups.decisions.set("a", decision);
  groups.decisions.set("b", { ...decision, sources: {}, reason: "no-grant" });
  await auditAccess(database, groups, "test-user", "mcp");
  const response = await app.request(auditPath + "?action=template.access&q=manual");
  expect(await response.json()).toMatchObject({
    total: 1,
    entries: [{ actorId: "test-user", channel: "mcp", outcome: "succeeded", objectId: "personal/contracts", decision }],
  });
  const csv = await (await app.request(auditPath + ".csv?action=template.access")).text();
  expect(csv).toContain("no-grant");
  expect(csv).toContain(decision.commit);
  expect(csv).toContain("access.json");
});
