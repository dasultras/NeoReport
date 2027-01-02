import { cloneDemo, demoSource } from "./test-source";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import {
  account,
  localGroup,
  groupMember,
  apikey,
  auditEvent,
  member,
  render as renders,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { oidcIdentity } from "./oidc-groups";
import { eq } from "drizzle-orm";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const ownerDatabase = createDatabase(databaseUrl.href);
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const keys = "/api/v1/admin/api-keys";
const batches = "/api/v1/batches";
let workDir: string;
let database: typeof import("./db").database;
let app: typeof import("./app").app;
let boss: typeof import("./services").boss;
let pdfs: typeof import("./services").pdfs;
let auth: typeof import("./auth").auth;
let payload: Record<string, unknown>;

beforeAll(async () => {
  await ownerDatabase.$client.query(`CREATE DATABASE ${databaseName}`);
  databaseUrl.pathname = `/${databaseName}`;
  workDir = await mkdtemp(join(tmpdir(), "neoreport-api-keys-"));
  process.env.DATABASE_URL = databaseUrl.href;
  process.env.TEMPLATE_REPOSITORIES = JSON.stringify([{ ...demoSource, webhookSecret: "test-hook-secret-1234" }]);
  process.env.PDF_STORAGE_DIR = join(workDir, "pdfs");
  delete process.env.DMS_ADAPTER;
  ({ database } = await import("./db"));
  await migrateDatabase(database);
  ({ app } = await import("./app"));
  ({ boss, pdfs } = await import("./services"));
  ({ auth } = await import("./auth"));
  const { loadTemplateRepo } = await import("./templates");
  const repo = await loadTemplateRepo(await cloneDemo(join(workDir, "source")), join(workDir, "repo"));
  repo.access.clear();
  payload = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
  await boss.start();
  await boss.createQueue("batch-render");
}, 60_000);

afterAll(async () => {
  await boss?.stop();
  await database?.$client.end();
  await ownerDatabase.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await ownerDatabase.$client.end();
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

async function signIn(name: string, role: "admin" | "member" = "admin") {
  const { internalAdapter, authCookies, secret } = await auth.$context;
  const user = await internalAdapter.createUser(
    { name, email: `${name}@example.test` },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  await database.update(member).set({ role }).where(eq(member.userId, user.id));
  const session = await internalAdapter.createSession(user.id);
  const cookie = `${authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, secret)}`)}`;
  return { id: user.id, cookie };
}

function request(path: string, options: { cookie?: string; secret?: string; body?: object; method?: string } = {}) {
  const { cookie, secret, body, method = body === undefined ? "GET" : "POST" } = options;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("Cookie", cookie);
  if (secret) headers.set("X-API-Key", secret);
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

type KeyMetadata = {
  id: string;
  name: string;
  scope: "render" | "batch";
  start: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

async function createKey(cookie: string, name: string, scope: KeyMetadata["scope"]) {
  const response = await request(keys, { cookie, body: { name, scope } });
  expect(response.status).toBe(201);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json() as Promise<{ key: KeyMetadata; secret: string }>;
}

test("combines roles, replaces assignments atomically and protects the last administrator", async () => {
  const admin = await signIn("first-admin");
  const other = await signIn("second-admin");
  const staff = await signIn("staff", "member");
  const path = "/api/v1/admin/roles";
  await database.insert(account).values(
    [admin, other, staff].map(({ id }) => ({
      id,
      userId: id,
      providerId: "oidc",
      accountId: oidcIdentity(parseEnv(process.env).OIDC_ISSUER, id),
    })),
  );
  const load = async (cookie = admin.cookie) => {
    const response = await request(path, { cookie });
    expect(response.status).toBe(200);
    return response.json() as Promise<{ revision: string; assignments: { userId: string; roles: string[] }[] }>;
  };
  const change = async (body: object, cookie = admin.cookie, revision?: string) =>
    (await request(path, { cookie, body: { revision: revision ?? (await load(cookie)).revision, ...body } })).status;
  expect((await request(path, { cookie: staff.cookie })).status).toBe(403);
  expect(await change({ save: "admin", permissions: ["audit"] })).toBe(409);
  expect(await change({ remove: "member" })).toBe(409);
  expect(await change({ save: "hr", permissions: ["audit"] })).toBe(204);
  expect(await change({ assign: staff.id, roles: ["member", "group-manager", "hr"] })).toBe(204);
  const check = async (name: string) => (await request("/api/v1/admin/" + name, { cookie: staff.cookie })).status;
  expect(await check("audit")).toBe(200);
  expect(await check("groups")).toBe(200);
  expect(await check("templates")).toBe(403);
  expect(await check("roles")).toBe(403);
  expect(await check("api-keys")).toBe(403);
  expect(await check("batches")).toBe(403);
  expect(
    (
      await request("/api/v1/admin/dms-login", {
        cookie: staff.cookie,
        body: { origin: "https://example.test", requireOidc: false },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await request(path, {
        cookie: staff.cookie,
        body: { revision: (await load()).revision, assign: staff.id, roles: ["admin"] },
      })
    ).status,
  ).toBe(403);
  expect(await (await request("/api/v1/me", { cookie: staff.cookie })).json()).toMatchObject({
    permissions: expect.arrayContaining(["groups", "audit"]),
  });
  expect(await (await request("/api/v1/templates", { cookie: staff.cookie })).json()).toEqual([]);
  expect(await change({ save: "other", permissions: ["roles"] })).toBe(400);
  expect(await change({ assign: staff.id, roles: ["missing"] })).toBe(409);
  const old = await load();
  expect(await change({ save: "hr", permissions: ["repositories"] })).toBe(204);
  expect(await check("audit")).toBe(403);
  expect(await check("templates")).toBe(200);
  expect(await change({ remove: "hr", replacement: "member" }, admin.cookie, old.revision)).toBe(409);
  expect(await change({ remove: "hr" })).toBe(409);
  expect(await change({ remove: "hr", replacement: "hr" })).toBe(409);
  expect(await change({ remove: "hr", replacement: "member" })).toBe(204);
  expect((await load()).assignments.find((m) => m.userId === staff.id)?.roles.toSorted()).toEqual([
    "group-manager",
    "member",
  ]);
  expect(await check("templates")).toBe(403);
  const { revision } = await load();
  const statuses = await Promise.all(
    [admin, other].map((u) => change({ assign: u.id, roles: ["member"] }, u.cookie, revision)),
  );
  expect(statuses.toSorted()).toEqual([204, 409]);
  const last = statuses[0] === 204 ? other : admin;
  expect(await change({ assign: last.id, roles: ["member"] }, last.cookie)).toBe(409);
});

test("lists safe key metadata and revokes an issuer's key from another admin session", async () => {
  const issuer = await signIn("issuer");
  const admin = await signIn("admin");
  const regular = await signIn("regular", "member");
  expect((await request(keys, { cookie: regular.cookie })).status).toBe(403);
  expect((await request("/api/auth/api-key/create", { cookie: regular.cookie, body: { name: "Other" } })).status).toBe(
    404,
  );

  const { key, secret } = await createKey(issuer.cookie, "Connector", "render");
  expect(key).toEqual({
    id: expect.any(String),
    name: "Connector",
    scope: "render",
    start: expect.any(String),
    createdAt: expect.any(String),
    lastUsedAt: null,
  });
  expect(secret.startsWith(key.start!)).toBe(true);
  expect(secret.length).toBeGreaterThan(key.start!.length);
  const [stored] = await database.select().from(apikey).where(eq(apikey.id, key.id));
  expect(stored?.key).toEqual(expect.any(String));
  expect(stored?.key).not.toBe(secret);
  expect(stored?.referenceId).toBe(issuer.id);
  const listed = await request(keys, { cookie: admin.cookie });
  expect(listed.status).toBe(200);
  expect(await listed.json()).toContainEqual(key);
  const missing = `/api/v1/renders/${crypto.randomUUID()}`;
  expect((await request(missing, { secret })).status).toBe(404);
  expect(await (await request(keys, { cookie: admin.cookie })).json()).toContainEqual({
    ...key,
    lastUsedAt: expect.any(String),
  });

  expect((await request(`${keys}/${key.id}`, { cookie: admin.cookie, method: "DELETE" })).status).toBe(204);
  expect(await (await request(keys, { cookie: admin.cookie })).json()).not.toContainEqual(
    expect.objectContaining({ id: key.id }),
  );
  expect((await request(missing, { secret })).status).toBe(401);
  const entries = await database.select().from(auditEvent).where(eq(auditEvent.objectId, key.id));
  expect(entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        action: "api-key.create",
        actorId: issuer.id,
        channel: "browser",
        outcome: "succeeded",
      }),
      expect.objectContaining({
        action: "api-key.revoke",
        actorId: admin.id,
        channel: "browser",
        outcome: "succeeded",
      }),
    ]),
  );
});

test("machine credentials access only their own renders and download batches within scope", async () => {
  const { id, cookie } = await signIn("operator");
  const { secret: first } = await createKey(cookie, "Downloads", "batch");
  const { secret: second } = await createKey(cookie, "Other downloads", "batch");
  const { secret: renderOnly } = await createKey(cookie, "Single PDFs", "render");
  const body = { templateRepoId: "demo", templateId: "rechnung", payload };
  const { templateRepos } = await import("./templates");
  const repo = templateRepos.get("demo")!;
  expect(await (await request("/api/v1/templates", { cookie })).json()).toEqual([]);
  expect((await request("/api/v1/render", { secret: renderOnly, body })).status).toBe(404);
  const [group] = await database.insert(localGroup).values({ key: "hr", name: "Personal" }).returning();
  repo.access.set("access.json", { hr: ["use"] });
  repo.access.set("templates/brief/access.json", {});
  const directory = await request("/api/v1/admin/groups", { cookie });
  const data = await directory.json();
  expect(data).toMatchObject({
    repositories: [
      expect.objectContaining({
        id: "demo",
        name: "Demo",
        commitSha: repo.commitSha,
        folders: expect.arrayContaining([
          { path: "", grants: { hr: ["use"] } },
          { path: "templates", grants: null },
          { path: "templates/brief", grants: {}, template: { id: "brief", title: expect.any(String) } },
        ]),
      }),
    ],
  });
  expect(JSON.stringify(data)).not.toContain("test-hook-secret");
  expect(JSON.stringify(data)).not.toContain(repo.dir);
  repo.access.delete("templates/brief/access.json");
  expect((await request("/api/v1/templates/demo/rechnung", { cookie })).status).toBe(404);
  await database.insert(groupMember).values({ userId: id, groupId: group!.id });
  expect((await request("/api/v1/templates/finance/rechnung", { cookie })).status).toBe(404);
  expect((await request("/api/v1/render", { cookie, body: { templateId: "rechnung", payload } })).status).toBe(400);
  const single = await request("/api/v1/render", { secret: renderOnly, body });
  expect(single.status).toBe(200);
  const renderId = single.headers.get("X-Render-Id");
  expect(renderId).toEqual(expect.any(String));
  expect((await request(`/api/v1/renders/${renderId}`, { secret: renderOnly })).status).toBe(200);
  expect((await request(`/api/v1/renders/${renderId}/pdf`, { secret: renderOnly })).status).toBe(200);
  expect((await request(`/api/v1/renders/${renderId}`, { secret: first })).status).toBe(404);
  expect((await request(`/api/v1/renders/${renderId}/pdf`, { cookie })).status).toBe(404);
  const browser = await request("/api/v1/render", { cookie, body });
  expect(browser.status).toBe(200);
  const browserRenderId = browser.headers.get("X-Render-Id");
  expect((await request(`/api/v1/renders/${browserRenderId}`, { secret: first })).status).toBe(404);

  const batchBody = { templateRepoId: "demo", templateId: "rechnung", items: [{ payload }] };
  expect((await request(batches, { secret: renderOnly, body: batchBody })).status).toBe(403);
  expect((await request(batches, { secret: first, body: { ...batchBody, target: "create" } })).status).toBe(403);
  const queued = await request(batches, { secret: first, body: batchBody });
  expect(queued.status).toBe(202);
  const { batchId, items } = (await queued.json()) as { batchId: string; items: { id: string }[] };
  const itemId = items[0]!.id;
  await pdfs.write(itemId, new TextEncoder().encode("%PDF-fixture").buffer);
  await database.update(renders).set({ status: "succeeded" }).where(eq(renders.id, itemId));
  const batchPath = `${batches}/${batchId}`;
  expect((await request(batchPath, { secret: first })).status).toBe(200);
  expect((await request(`${batchPath}/items/${itemId}/pdf`, { secret: first })).status).toBe(200);
  expect(await (await request(batches, { secret: first })).json()).toContainEqual(expect.objectContaining({ batchId }));
  expect(await (await request(batches, { secret: second })).json()).toEqual([]);
  expect((await request(batchPath, { cookie })).status).toBe(404);
  expect((await request(`${batchPath}/items/${itemId}/pdf`, { secret: second })).status).toBe(404);
  expect((await request(`${batchPath}/retry`, { secret: second, body: {} })).status).toBe(404);
  expect((await request(`${batchPath}/retry`, { secret: first, body: {} })).status).toBe(202);

  const forbidden = await Promise.all(
    [keys, "/api/v1/me", "/api/v1/dms/status", "/api/v1/templates"].map((path) => request(path, { secret: first })),
  );
  expect(forbidden.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
  const session = await request("/api/auth/get-session", { secret: first });
  expect(await session.json()).toBeNull();
  expect(session.headers.has("Set-Cookie")).toBe(false);
  expect((await request("/api/mcp", { secret: first, method: "POST" })).status).toBe(401);
  expect((await request("/api/v1/repo/demo/rechnung/templates/rechnung/main.typ", { cookie })).status).toBe(200);
  expect((await request("/api/v1/repo/demo/brief/templates/rechnung/main.typ", { cookie })).status).toBe(404);
  await database.delete(groupMember).where(eq(groupMember.userId, id));
  expect((await request("/api/v1/render", { secret: renderOnly, body })).status).toBe(404);
  expect((await request("/api/v1/repo/demo/rechnung/templates/rechnung/main.typ", { cookie })).status).toBe(404);
  expect((await request(`/api/v1/renders/${renderId}/pdf`, { secret: renderOnly })).status).toBe(404);
  await database.update(member).set({ role: "reader" }).where(eq(member.userId, id));
  expect((await request(batchPath, { secret: first })).status).toBe(403);
}, 30_000);

test("keeps provisioned repositories private and locks them for create and edit", async () => {
  const { cookie } = await signIn("repo-admin");
  const path = "/api/v1/admin/templates";
  const sources = await (await request(path, { cookie })).json();
  expect(sources).toContainEqual(expect.objectContaining({ id: demoSource.id, locked: true }));
  expect(JSON.stringify(sources)).not.toContain("test-hook-secret");
  expect(JSON.stringify(sources)).not.toContain(demoSource.url);
  const body = { ...demoSource, name: "Replacement" };
  expect((await request(path, { cookie, body })).status).toBe(409);
  expect((await request(path, { cookie, body: { ...body, edit: true } })).status).toBe(409);
  expect(
    (await request(path, { cookie, body: { ...body, id: "payroll", url: "https://user:pass@example.test" } })).status,
  ).toBe(400);
  expect((await request(path, { cookie, body: { ...body, id: "payroll", edit: true } })).status).toBe(409);
  const local = { ...body, id: "payroll" };
  const created = await request(path, { cookie, body: local });
  expect(created.status).toBe(200);
  expect(await created.json()).toMatchObject({ id: local.id, locked: false, url: local.url, templates: [] });
  expect((await request(path, { cookie, body: local })).status).toBe(409);
  const updated = await request(path, { cookie, body: { ...local, edit: true, name: "Personal" } });
  expect(await updated.json()).toMatchObject({ id: local.id, name: "Personal", locked: false });
  expect(await (await request("/api/v1/templates", { cookie })).json()).toEqual([]);
}, 60000);
