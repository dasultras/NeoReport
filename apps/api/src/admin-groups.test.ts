import { $ } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTemplateRepo, templateRepos } from "./templates";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { account, auditEvent, groupProof, user } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { eq } from "drizzle-orm";
import { activeGroups, localGroupKeys, permitted } from "./template-access";
import { oidcIdentity, confirmGroups, pruneGroupProofs } from "./oidc-groups";
import { reconcilePublished } from "./reviews";
import { adminGroupRoutes } from "./admin-groups";
import { provisionMembership } from "./membership";
import type { AppEnv } from "./rbac";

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
    c.set("user", c.req.header("X-Reviewer") ? { ...jan, id: "mira", name: "Mira" } : jan);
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
    groups: [
      { id, key: group.key, name: "Team", members: [jan.id], mappings: [mapping] },
      { key: "oidc-members", members: [] },
    ],
    users: [{ id: jan.id, name: jan.name }],
  });
  expect((await update({ removeMapping: mapping })).status).toBe(200);
  expect(await directory()).toMatchObject({
    groups: [{ id, members: [jan.id], mappings: [] }, { key: "oidc-members" }],
  });
  expect((await update({ removeUser: jan.id })).status).toBe(200);
  expect(await directory()).toMatchObject({ groups: [{ id, members: [] }, { key: "oidc-members" }] });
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

test("requires a different admin, the reviewed commit and an unchanged repository for access changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nr-review-"));
  const source = { id: "hr", name: "Personal", url: join(dir, "origin.git"), branch: "main" };
  const request = (body: object, reviewer = false) =>
    app.request("/api/v1/admin/access/" + source.id, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(reviewer ? { "X-Reviewer": "mira" } : {}) },
      body: JSON.stringify(body),
    });
  try {
    await db.insert(user).values({ ...jan, id: "mira", email: "mira@example.test" });
    await provisionMembership(db, "mira");
    const seed = join(dir, "seed");
    await $`git init --quiet -b main ${seed}`;
    await Bun.write(join(seed, "templates/hr/main.typ"), "Contract");
    await Bun.write(join(seed, "templates/hr/schema.json"), '{"x-template-id":"contract"}');
    await $`git -C ${seed} add .`;
    await $`git -C ${seed} -c user.name=Test -c user.email=test@example.test commit --quiet -m initial`;
    await $`git clone --quiet --bare ${seed} ${source.url}`;
    const repo = await loadTemplateRepo(source, dir);
    const group = await change({ name: "Leitung", key: "lead" });
    expect(group.status).toBe(201);
    const propose = (folder: string, grants: object) =>
      request({ base: repo.commitSha, changes: [{ path: folder, grants }] });
    expect((await propose("../outside", {})).status).toBe(400);
    expect((await propose("templates/hr", { unknown: ["use"] })).status).toBe(400);
    expect((await propose("templates/hr", { lead: ["root"] })).status).toBe(400);
    const proposal = await propose("templates/hr", { lead: ["use"] });
    expect(proposal.status).toBe(200);
    const { sha } = (await proposal.json()) as { sha: string };
    expect(templateRepos.get("hr")!.access.size).toBe(0);
    expect((await request({ publish: sha })).status).toBe(403);
    expect((await request({ publish: "0".repeat(40) }, true)).status).toBe(409);
    await db.$client.query(`
      CREATE SEQUENCE attempts START WITH 2;
      CREATE FUNCTION fail_after_push() RETURNS trigger AS $$
      BEGIN
        IF nextval('attempts') <= 2 THEN RAISE EXCEPTION 'database unavailable after push'; END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER after_push BEFORE DELETE ON access_review FOR EACH ROW EXECUTE FUNCTION fail_after_push();
    `);
    expect((await request({ publish: sha }, true)).status).toBe(200);
    expect(await db.query.accessReview.findFirst()).toBeUndefined();
    const events = await db.select().from(auditEvent);
    expect(events.filter((event) => event.objectId === "hr/" + sha)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "access.submit", actorId: jan.id, outcome: "succeeded" }),
        expect.objectContaining({ action: "access.publish", actorId: jan.id, outcome: "failed" }),
        expect.objectContaining({ action: "access.publish", actorId: "mira", outcome: "succeeded" }),
      ]),
    );
    expect(templateRepos.get("hr")!.access.get("templates/hr/access.json")).toEqual({ lead: ["use"] });
    expect((await propose("", {})).status).toBe(409);
    const next = await request({ base: sha, changes: [{ path: "templates/hr", grants: null }] });
    const second = (await next.json()) as { sha: string };
    await $`git -C ${seed} pull --quiet ${source.url} main`;
    await $`git -C ${seed} -c user.name=Test -c user.email=test@example.test commit --quiet --allow-empty -m changed`;
    await $`git -C ${seed} push --quiet ${source.url} main`;
    expect((await request({ publish: second.sha }, true)).status).toBe(409);
    expect((await request({ discard: second.sha }, true)).status).toBe(200);
    expect(await $`git ls-remote --heads ${source.url} 'refs/heads/neoreport/reviews/*'`.text()).toBe("");

    const current = await loadTemplateRepo(source, dir, new Set(["lead"]));
    const retry = await request({ base: current.commitSha, changes: [{ path: "templates/hr", grants: null }] });
    const { sha: published } = (await retry.json()) as { sha: string };
    await db.$client.query("ALTER SEQUENCE attempts RESTART WITH 1");
    expect((await request({ publish: published }, true)).status).toBe(202);
    expect(templateRepos.get("hr")!.access.size).toBe(0);
    expect(await db.query.accessReview.findFirst()).toMatchObject({ sha: published });
    await db.$client.query("DROP TRIGGER after_push ON access_review");
    await reconcilePublished(db, templateRepos.get("hr")!);
    expect(
      await db
        .select()
        .from(auditEvent)
        .where(eq(auditEvent.objectId, "hr/" + published)),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ action: "repo.sync", outcome: "succeeded" })]));
    expect(await db.query.accessReview.findFirst()).toBeUndefined();
  } finally {
    templateRepos.delete("hr");
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

test("binds OIDC membership to issuer and subject and preserves independent manual access", async () => {
  const issuer = parseEnv(process.env).OIDC_ISSUER;
  const identity = oidcIdentity(issuer, "sub-jan");
  expect(identity).not.toBe(oidcIdentity("https://other.example.test", "sub-jan"));
  const identityRow = { providerId: "oidc", id: "provider-jan", accountId: identity, userId: jan.id };
  await db.insert(account).values(identityRow);
  const created = await change({ key: "contracts", name: "Verträge" });
  const { id } = (await created.json()) as { id: string };
  const update = (body: object) => change(body, "/" + id);
  const allowed = async () => (await activeGroups(db, jan.id)).has("contracts");
  await update({ addMapping: "HR-DE" });
  expect(await allowed()).toBe(false);
  const future = new Date(Date.now() + 60_000);
  await confirmGroups(db, issuer, "sub-else", ["HR-DE"], future);
  await confirmGroups(db, "https://other.example.test", "sub-jan", ["HR-DE"], future);
  expect(await allowed()).toBe(false);
  await confirmGroups(db, issuer, "sub-jan", ["HR-DE"], future);
  expect(await allowed()).toBe(true);
  await update({ addUser: jan.id });
  expect(await directory()).toMatchObject({
    groups: expect.arrayContaining([
      expect.objectContaining({
        key: "contracts",
        members: [jan.id],
        external: [expect.objectContaining({ userId: jan.id, externalGroup: "HR-DE", issuer })],
      }),
    ]),
  });
  await confirmGroups(db, issuer, "sub-jan", [], future);
  expect(await allowed()).toBe(true);
  await update({ removeUser: jan.id });
  expect(await allowed()).toBe(false);
  await confirmGroups(db, issuer, "sub-jan", ["HR-DE"], future);
  await confirmGroups(db, issuer, "sub-jan", undefined, undefined);
  expect(await allowed()).toBe(true);
  await db.update(groupProof).set({ expiresAt: new Date(0) });
  expect(await allowed()).toBe(false);
  await pruneGroupProofs(db);
  expect(await db.select().from(groupProof)).toHaveLength(0);
  await confirmGroups(db, issuer, "sub-jan", ["HR-DE"], future);
  await update({ removeMapping: { issuer, externalGroup: "HR-DE" } });
  expect(await allowed()).toBe(false);
});

test("the built-in group follows the current OIDC issuer and only grants explicitly shared folders", async () => {
  await db.insert(user).values({ ...jan, id: "lea", email: "lea@example.test" });
  await provisionMembership(db, "lea");
  const identity = { id: "sso", userId: "lea", providerId: "oidc" };
  const key = "oidc-members";
  expect((await change({ key, name: "Other" })).status).toBe(409);
  expect((await localGroupKeys(db)).has(key)).toBe(true);
  await db.insert(account).values({ ...identity, accountId: oidcIdentity("https://old.example.test", "abc") });
  expect((await activeGroups(db, "lea")).has(key)).toBe(false);
  await db
    .update(account)
    .set({ accountId: oidcIdentity(parseEnv(process.env).OIDC_ISSUER, "abc") })
    .where(eq(account.id, identity.id));
  const groups = await activeGroups(db, "lea");
  expect(groups.sources.get(key)).toEqual(["oidc"]);
  expect(await directory()).toMatchObject({
    groups: expect.arrayContaining([expect.objectContaining({ key, members: expect.arrayContaining(["lea"]) })]),
  });
  const dir = await mkdtemp(join(tmpdir(), "nr-default-access-"));
  try {
    const source = { id: "defaults", name: "Defaults", url: join(dir, "source"), branch: "main" };
    await $`git init --quiet -b main ${source.url}`;
    await Bun.write(join(source.url, "templates/brief/access.json"), '{"grants":{"oidc-members":["use"]}}');
    await $`git -C ${source.url} add .`;
    await $`git -C ${source.url} -c user.name=Test -c user.email=test@example.test commit --quiet -m initial`;
    const repo = await loadTemplateRepo(source, dir, await localGroupKeys(db));
    expect(permitted(repo, "templates/brief", groups, "use")).toBe(true);
    expect(permitted(repo, "templates/brief", groups, "edit")).toBe(false);
    expect(permitted(repo, "templates/new", groups, "use")).toBe(false);
  } finally {
    templateRepos.delete("defaults");
    await rm(dir, { recursive: true, force: true });
  }
});
