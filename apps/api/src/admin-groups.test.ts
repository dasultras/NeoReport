import { afterAll, beforeAll, expect, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { auditEvent, user } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { adminGroupRoutes } from "./admin-groups";
import { provisionMembership, type AppEnv } from "./rbac";

const url = new URL(parseEnv(process.env).DATABASE_URL);
const name = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const owner = createDatabase(url.href);
url.pathname = "/" + name;
const db = createDatabase(url.href);
const path = "/api/v1/admin/groups";
const app = new OpenAPIHono<AppEnv>();
const jan = {
  id: "jan",
  name: "Jan",
  email: "jan@example.test",
  createdAt: new Date(),
  updatedAt: new Date(),
  emailVerified: true,
};

const directory = async () => (await app.request(path)).json();

beforeAll(async () => {
  await owner.$client.query(`CREATE DATABASE ${name}`);
  await migrateDatabase(db);
  await db.insert(user).values(jan);
  await provisionMembership(db, jan.id);
  const org = await db.query.organization.findFirst();
  app.use(async (c, next) => {
    c.set("user", jan);
    c.set("membership", { role: c.req.header("X-Test-Role") === "member" ? "member" : "admin", organization: org! });
    await next();
  });
  app.route("/", adminGroupRoutes(db));
});

afterAll(async () => {
  await db.$client.end();
  await owner.$client.query(`DROP DATABASE IF EXISTS ${name}`);
  await owner.$client.end();
});

function change(body: object, suffix = "", role = "admin") {
  return app.request(path + suffix, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Role": role },
    body: JSON.stringify(body),
  });
}

test("restricts the group directory and membership changes to administrators", async () => {
  expect((await app.request(path, { headers: { "X-Test-Role": "member" } })).status).toBe(403);
  expect((await change({ key: "hr", name: "Personal" }, "", "member")).status).toBe(403);
  expect((await change({ key: "hr/*", name: "Personal" })).status).toBe(400);
});

test("keeps a stable group key, independent manual members and external mappings with an audit trail", async () => {
  const group = { key: "personal-service", name: "Personalservice" };
  const created = await change(group);
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  expect((await change(group)).status).toBe(409);
  expect((await change({ name: "Team", key: "other" }, "/" + id)).status).toBe(400);
  const update = (body: object) => change(body, "/" + id);
  expect((await update({ name: "Team" })).status).toBe(200);
  expect((await update({ addUser: "missing" })).status).toBe(404);
  expect((await update({ addUser: jan.id })).status).toBe(200);
  expect((await update({ addUser: jan.id })).status).toBe(200);
  expect((await update({ addMapping: "HR-DE" })).status).toBe(200);
  const mapping = { issuer: parseEnv(process.env).OIDC_ISSUER, externalGroup: "HR-DE" };
  expect(await directory()).toMatchObject({
    groups: [{ id, key: group.key, name: "Team", members: [jan.id], mappings: [mapping] }],
    users: [{ id: jan.id, name: jan.name }],
  });
  expect((await update({ removeMapping: mapping })).status).toBe(200);
  expect(await directory()).toMatchObject({ groups: [{ id, members: [jan.id], mappings: [] }] });
  expect((await update({ removeUser: jan.id })).status).toBe(200);
  expect(await directory()).toMatchObject({ groups: [{ id, members: [] }] });
  const audit = await db.select().from(auditEvent);
  expect(audit.map((row) => row.action).toSorted()).toEqual([
    "group.create",
    "group.mapping.add",
    "group.mapping.remove",
    "group.member.add",
    "group.member.remove",
    "group.rename",
  ]);
  expect(audit.every((row) => row.actorId === jan.id)).toBe(true);
});
