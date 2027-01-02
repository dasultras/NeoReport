import { demoSource } from "./test-source";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFakeDvelop,
  fakeBindings,
  fakeGroups,
  fakeObjects,
  fakeRepoId,
  fakeSessions,
} from "@neoreport/adapter-dvelop/fake";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import {
  auditEvent,
  localGroup,
  groupMember,
  account,
  member,
  render as renders,
  user,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { oidcIdentity } from "./oidc-groups";
import { sign } from "hono/jwt";
import { makeSignature } from "better-auth/crypto";
import { $ } from "bun";
import { eq } from "drizzle-orm";
import { loadTemplateRepo, templateRepos } from "./templates";

const fake = createFakeDvelop();
const dms = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: fake.fetch });
const adminUrl = parseEnv(process.env).DATABASE_URL;
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const testEnv = {
  DATABASE_URL: Object.assign(new URL(adminUrl), { pathname: `/${databaseName}` }).href,
  DMS_ADAPTER: "dvelop",
  DVELOP_BASE_URL: dms.url.origin,
};
const previousEnv = Object.fromEntries(Object.keys(testEnv).map((key) => [key, process.env[key]]));
const admin = createDatabase(adminUrl);
await admin.$client.query(`CREATE DATABASE ${databaseName}`);
Object.assign(process.env, testEnv);
const { database } = await import("./db");
let adminSession: string;
let app: typeof import("./app").app;
let auth: typeof import("./auth").auth;

const invoice = {
  kunde: { name: "Hofmann Bau GmbH", strasse: "Am Werkhof 7", plz: "54321", ort: "Beispielstadt", kundennummer: "K-1" },
  rechnung: { nummer: "RE-2026-0001", datum: "2026-12-10", kostenstelle: "4711" },
  positionen: [{ beschreibung: "Wartung", menge: 1, einheit: "Pauschal", einzelpreis: 480, ust: 19 }],
};
const objects = `/api/v1/dms/dvelop/${fakeRepoId}/objects`;
const invoiceParent = "templates/50/Hilfe zur Pflege";
const invoicePath = `${invoiceParent}/Rechnung #1`;
let workDir: string;

type Stored = { renderId: string; objectId: string; versionId?: string; href?: string; linked?: boolean };
const read = <T = Record<string, unknown>>(response: Response) => response.json() as Promise<T>;

function call(
  token: string | undefined,
  path: string,
  init: { method?: string; body?: unknown; session?: string } = {},
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  const cookies = [init.session, token && `AuthSessionId=${encodeURIComponent(token)}`].filter(Boolean);
  if (cookies.length) headers.set("Cookie", cookies.join("; "));
  return app.request(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function platformSession(email: string, emailVerified = true) {
  const { internalAdapter, authCookies, secret } = await auth.$context;
  const local = await internalAdapter.createUser(
    { email, name: "OIDC User", emailVerified },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  const iss = parseEnv(process.env).OIDC_ISSUER;
  await database.insert(account).values({
    providerId: "oidc",
    id: crypto.randomUUID(),
    userId: local.id,
    accountId: oidcIdentity(iss, local.id),
    idToken: await sign({ iss, sub: local.id, email, email_verified: emailVerified }, secret),
  });
  const active = await internalAdapter.createSession(local.id);
  const signed = `${active.token}.${await makeSignature(active.token, secret)}`;
  return { userId: local.id, session: `${authCookies.sessionToken.name}=${encodeURIComponent(signed)}` };
}

function store(token: string, body: Record<string, unknown>) {
  return call(token, `/api/v1/dms/dvelop/${fakeRepoId}/documents`, {
    body: {
      templateRepoId: "demo",
      contextDocId: fakeObjects.folder,
      bindingId: "rechnung-ausgang",
      mode: "new",
      payload: invoice,
      renderId: crypto.randomUUID(),
      ...body,
    },
  });
}

function registerContextActions(repoId: string) {
  return call(fakeSessions.admin, `/api/v1/admin/dvelop/${repoId}/extensions`, { body: {}, session: adminSession });
}

beforeAll(async () => {
  expect((await database.$client.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe(
    databaseName,
  );
  await migrateDatabase(database);
  ({ app } = await import("./app"));
  ({ auth } = await import("./auth"));
  workDir = await mkdtemp(join(tmpdir(), "neoreport-dvelop-"));
  const source = join(workDir, "source");
  await $`git clone --quiet --depth 1 ${demoSource.url} ${source}`;
  await mkdir(join(source, invoiceParent), { recursive: true });
  await rename(join(source, "templates/rechnung"), join(source, invoicePath));
  await Bun.write(join(source, invoicePath, "dms-bindings.json"), JSON.stringify(fakeBindings));
  await $`git -C ${source} add -A`;
  await $`git -C ${source} -c user.name=Test -c user.email=test@neoreport.local commit --quiet -m ${"test: bind invoices"}`;
  const repo = await loadTemplateRepo({ ...demoSource, url: source }, join(workDir, "repo"));
  repo.access.clear();
  repo.access.set("access.json", { hr: ["use"] });
  await call(fakeSessions.writer, "/api/v1/me");
  const [group] = await database.insert(localGroup).values({ key: "hr", name: "Personal" }).returning();
  const [writer] = await database.select({ id: account.userId }).from(account).where(eq(account.accountId, "u-wim"));
  await database.insert(groupMember).values({ groupId: group!.id, userId: writer!.id });
}, 60_000);

afterAll(async () => {
  await database.$client.end();
  await admin.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await admin.$client.end();
  await dms.stop(true);
  await rm(workDir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("gateway and silent SSO", () => {
  test("finds the moved template and serves its example and Typst source", async () => {
    const response = await call(fakeSessions.writer, "/api/v1/templates/demo/rechnung");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      path: invoicePath,
      schema: { "x-template-id": "rechnung" },
      example: { kunde: expect.any(Object) },
    });

    const path = invoicePath.split("/").map(encodeURIComponent).join("/");
    const source = await call(fakeSessions.writer, `/api/v1/repo/demo/rechnung/${path}/main.typ`);
    expect(source.status).toBe(200);
    expect(await source.text()).toBe(await Bun.file(join(workDir, "source", invoicePath, "main.typ")).text());
  });

  test("a valid AuthSessionId signs in the d.velop user for template use", async () => {
    const response = await call(fakeSessions.writer, "/api/v1/me");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: expect.any(String),
      name: "Wim Writer",
      email: "wim@dvelop.test",
      role: "member",
      roles: ["member"],
      permissions: [],
      sessionSource: "dvelop",
      canReview: false,
      organization: { id: expect.any(String), name: "NeoReport", slug: "neoreport" },
    });
  });

  test("requires an OIDC session for template review, even when the DMS account is linked", async () => {
    expect((await call(fakeSessions.writer, "/api/v1/template-reviews")).status).toBe(403);
  });

  test("an expired session answers 401 with a local login URL, the context entry redirects to it", async () => {
    const response = await call("expired", "/api/v1/me");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "d.velop session expired",
      loginUrl: `/identityprovider/login?redirect=${encodeURIComponent("/neoreport/")}`,
    });

    const entry = `/api/v1/dms/dvelop/client?repoId=${fakeRepoId}&docId=${fakeObjects.folder}&mode=create`;
    const redirect = await call("expired", entry);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("Location")).toBe(
      `/identityprovider/login?redirect=${encodeURIComponent(`/neoreport${entry}`)}`,
    );
  });

  test("the context entry opens the web UI for a valid session", async () => {
    const response = await call(
      fakeSessions.writer,
      `/api/v1/dms/dvelop/client?repoId=${fakeRepoId}&docId=${fakeObjects.plainPdf}&mode=edit`,
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      `/neoreport/dms/dvelop?repoId=${fakeRepoId}&docId=${fakeObjects.plainPdf}&mode=edit`,
    );
  });

  test("without d.velop credentials the API stays closed", async () => {
    expect((await call(undefined, "/api/v1/me")).status).toBe(401);
    expect((await call(undefined, `${objects}/${fakeObjects.folder}/templates`)).status).toBe(401);
  });

  test("the context entry redirects to the d.velop login when the session cookie is absent", async () => {
    const entry = `/api/v1/dms/dvelop/client?repoId=${fakeRepoId}&docId=${fakeObjects.folder}`;
    const redirect = await call(undefined, entry);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("Location")).toBe(
      `/identityprovider/login?redirect=${encodeURIComponent(`/neoreport${entry}`)}`,
    );
  });

  test("an OIDC session cannot use another d.velop principal on the same request", async () => {
    const { session } = await platformSession("separate@neoreport.test");

    const me = await call(fakeSessions.writer, "/api/v1/me", { session });
    expect(await me.json()).toMatchObject({ name: "OIDC User", role: "member", sessionSource: "oidc" });
    expect((await call(fakeSessions.writer, `${objects}/${fakeObjects.folder}/templates`, { session })).status).toBe(
      403,
    );
    const expired = await call("expired", `${objects}/${fakeObjects.folder}/templates`, { session });
    expect(expired.status).toBe(401);
    expect(expired.headers.get("X-NeoReport-Login")).toBe("dvelop");
  });

  test("an explicitly linked principal keeps local reader restrictions on d.velop routes", async () => {
    const { userId, session } = await platformSession("rita@neoreport.test");
    await database.update(member).set({ role: "reader" }).where(eq(member.userId, userId));
    await database.insert(account).values({
      id: `${dms.url.origin}/identityprovider/scim/u-rita`,
      accountId: "u-rita",
      providerId: "dvelop",
      userId,
    });

    try {
      expect((await call(fakeSessions.reader, `${objects}/${fakeObjects.folder}/templates`, { session })).status).toBe(
        200,
      );
      expect(
        (await call(fakeSessions.reader, `/api/v1/dms/dvelop/${fakeRepoId}/documents`, { session, body: {} })).status,
      ).toBe(403);
      expect(await (await call(fakeSessions.reader, "/api/v1/me", { session })).json()).toMatchObject({
        role: "reader",
      });
    } finally {
      await database.delete(user).where(eq(user.id, userId));
    }
  });

  test("a local verification flag cannot replace the verified address in the OIDC login", async () => {
    const { userId, session } = await platformSession("ada@dvelop.test", false);
    try {
      await database.update(user).set({ emailVerified: true }).where(eq(user.id, userId));
      expect(await (await call(fakeSessions.admin, "/api/v1/me", { session })).json()).toMatchObject({
        dmsLink: { assigned: false },
      });
    } finally {
      await database.delete(user).where(eq(user.id, userId));
    }
  });
  test("only two live sessions and a verified matching OIDC email link automatically", async () => {
    const { userId, session } = await platformSession("ada@dvelop.test");
    try {
      const path = `${objects}/${fakeObjects.folder}/templates`;
      const owner = async () => database.query.account.findFirst({ where: eq(account.accountId, "u-ada") });
      expect((await call("expired", path, { session })).status).toBe(401);
      expect(await owner()).toBeUndefined();
      expect((await call(fakeSessions.admin, path, { session })).status).toBe(200);
      expect((await owner())?.userId).toBe(userId);
      const rules = templateRepos.get("demo")!.access;
      rules.set("templates/brief/access.json", { "oidc-members": ["use"] });
      try {
        const brief = "/api/v1/templates/demo/brief";
        expect((await call(undefined, brief, { session })).status).toBe(200);
        expect((await call(fakeSessions.admin, brief)).status).toBe(404);
      } finally {
        rules.delete("templates/brief/access.json");
      }
      expect((await call(fakeSessions.admin, "/api/v1/me")).status).toBe(200);
      expect(await database.select().from(auditEvent).where(eq(auditEvent.action, "dms.link.auto"))).toHaveLength(1);
    } finally {
      await database.delete(user).where(eq(user.id, userId));
    }
  });
  test.each([
    ["ada@dvelop.test", false],
    ["different@example.test", true],
  ] as const)("requires confirmation for %s", async (email, verified) => {
    const { userId, session } = await platformSession(email, verified);
    try {
      const path = "/api/v1/dms-link";
      const body = { origin: dms.url.origin, id: "u-ada", userId };
      expect(await (await call(fakeSessions.admin, "/api/v1/me", { session })).json()).toMatchObject({
        dmsLink: { ...body, assigned: false },
      });
      expect((await call(fakeSessions.admin, path, { body })).status).toBe(401);
      expect((await call(undefined, path, { session, body })).status).toBe(401);
      expect((await call(fakeSessions.admin, path, { session, body: { ...body, userId: "other" } })).status).toBe(409);
      expect((await call("expired", path, { session, body })).status).toBe(401);
      expect((await call(fakeSessions.reader, path, { session, body })).status).toBe(409);
      expect((await call(fakeSessions.admin, path, { session, body })).status).toBe(204);
      expect((await call(fakeSessions.admin, `${objects}/${fakeObjects.folder}/templates`, { session })).status).toBe(
        200,
      );
    } finally {
      await database.delete(user).where(eq(user.id, userId));
    }
  });
});

describe("roles", () => {
  beforeAll(async () => {
    const { userId, session } = await platformSession("local-admin@example.test");
    await database.insert(account).values({
      id: `${dms.url.origin}/identityprovider/scim/u-ada`,
      accountId: "u-ada",
      providerId: "dvelop",
      userId,
    });
    expect((await call(fakeSessions.admin, "/api/v1/admin/groups", { session })).status).toBe(403);
    await database.update(member).set({ role: "admin" }).where(eq(member.userId, userId));
    adminSession = session;
    await call(fakeSessions.reader, "/api/v1/me");
    const [reader] = await database.select({ id: account.userId }).from(account).where(eq(account.accountId, "u-rita"));
    await database.update(member).set({ role: "reader" }).where(eq(member.userId, reader!.id));
  });

  test("a d.velop administrator cannot administer NeoReport without an OIDC session", async () => {
    expect((await call(fakeSessions.admin, "/api/v1/admin/groups", { session: adminSession })).status).toBe(200);
    expect((await call(fakeSessions.admin, "/api/v1/admin/groups")).status).toBe(403);
    expect((await call(fakeSessions.admin, `/api/v1/admin/dvelop/${fakeRepoId}/installation-test`)).status).toBe(403);
    expect(await (await call(fakeSessions.admin, "/api/v1/me")).json()).toMatchObject({
      role: "member",
      roles: ["member"],
      permissions: [],
      sessionSource: "dvelop",
    });
  });

  test("a verified d.velop account without membership sees no templates", async () => {
    expect((await call(fakeSessions.outsider, "/api/v1/me")).status).toBe(200);
    expect(await (await call(fakeSessions.outsider, "/api/v1/templates")).json()).toEqual([]);
  });

  test("only current matching d.velop identities can use a DMS group grant", async () => {
    const origin = dms.url.origin;
    const directory = await call(undefined, "/api/v1/admin/groups", { session: adminSession });
    const { groups } = await read<{ groups: { id: string; key: string }[] }>(directory);
    const path = "/api/v1/admin/groups/" + groups.find((g) => g.key === "hr")!.id;
    const map = (dmsGroups: string[] | "all") =>
      call(undefined, path, { session: adminSession, body: { origin, dmsGroups } });
    const preview = (token?: string, session?: string) => call(token, "/api/v1/templates/demo/rechnung", { session });
    expect((await preview(fakeSessions.outsider)).status).toBe(404);
    expect((await map("all")).status).toBe(200);
    expect((await preview(fakeSessions.outsider)).status).toBe(200);
    expect(await (await call(fakeSessions.outsider, "/api/v1/templates?usage=batch")).json()).toEqual([]);
    expect(await (await call(fakeSessions.writer, "/api/v1/templates?usage=batch")).json()).toContainEqual(
      expect.objectContaining({ id: "rechnung" }),
    );
    expect(
      (
        await call(fakeSessions.outsider, "/api/v1/batches", {
          body: { templateRepoId: "demo", templateId: "rechnung", target: "download", items: [{ payload: invoice }] },
        })
      ).status,
    ).toBe(404);
    expect((await call(fakeSessions.outsider, "/api/mcp", { body: {} })).status).toBe(401);
    expect((await preview(undefined, adminSession)).status).toBe(404);
    expect((await preview(fakeSessions.admin, adminSession)).status).toBe(200);
    expect((await preview(fakeSessions.outsider, adminSession)).status).toBe(404);
    expect((await preview("expired")).status).toBe(401);
    expect((await map([fakeGroups.admin])).status).toBe(200);
    expect((await preview(fakeSessions.outsider)).status).toBe(404);
    expect((await preview(fakeSessions.admin)).status).toBe(200);
    expect((await call(fakeSessions.admin, "/api/v1/admin/groups")).status).toBe(403);
    expect((await map([])).status).toBe(200);
    expect((await preview(fakeSessions.admin)).status).toBe(404);
    expect((await preview(fakeSessions.writer)).status).toBe(200);
  });

  test("can require OIDC for one d.velop origin, including direct IDs and client redirects", async () => {
    const update = (requireOidc: boolean, origin = dms.url.origin) =>
      call(undefined, "/api/v1/admin/dms-login", { session: adminSession, body: { origin, requireOidc } });
    expect((await update(true, "https://other.example.test")).status).toBe(409);
    try {
      expect((await update(true)).status).toBe(204);
      expect((await call(fakeSessions.writer, "/api/v1/me")).status).toBe(401);
      expect((await call(fakeSessions.writer, "/api/v1/templates/demo/rechnung")).status).toBe(401);
      expect((await call(fakeSessions.writer, `${objects}/${fakeObjects.folder}/templates`)).status).toBe(401);
      const entry = await call(
        fakeSessions.writer,
        `/api/v1/dms/dvelop/client?repoId=${fakeRepoId}&docId=${fakeObjects.folder}`,
      );
      expect(entry.status).toBe(302);
      expect(entry.headers.get("location")).toStartWith("/neoreport/anmelden?");
      expect(
        (await call(fakeSessions.admin, `${objects}/${fakeObjects.folder}/templates`, { session: adminSession }))
          .status,
      ).toBe(200);
      expect(
        (await call(fakeSessions.writer, `${objects}/${fakeObjects.folder}/templates`, { session: adminSession }))
          .status,
      ).toBe(403);
    } finally {
      await update(false);
    }
    expect((await call(fakeSessions.writer, "/api/v1/me")).status).toBe(200);
  });

  test("removing an OIDC membership takes effect on an existing session without reprovisioning", async () => {
    const { userId, session } = await platformSession("revoked@neoreport.test");
    expect(await (await call(undefined, "/api/v1/me", { session })).json()).toMatchObject({ role: "member" });

    await database.update(member).set({ role: "reader" }).where(eq(member.userId, userId));
    expect((await call(undefined, "/api/v1/dms/store", { session, body: {} })).status).toBe(403);
    await database.delete(member).where(eq(member.userId, userId));

    expect((await call(undefined, "/api/v1/me", { session })).status).toBe(403);
    expect((await call(undefined, "/api/v1/dms/store", { session, body: {} })).status).toBe(403);
    expect(await database.select().from(member).where(eq(member.userId, userId))).toEqual([]);
  });

  test("the organization plugin does not offer a public membership API", async () => {
    const { session } = await platformSession("org-endpoints@neoreport.test");
    expect((await call(undefined, "/api/auth/organization/list", { session })).status).toBe(404);
  });

  test("readers read the context but cannot store, version or link", async () => {
    expect((await call(fakeSessions.reader, `${objects}/${fakeObjects.folder}/templates`)).status).toBe(200);
    expect((await store(fakeSessions.reader, {})).status).toBe(403);
    expect(
      (
        await call(fakeSessions.reader, `${objects}/${fakeObjects.plainPdf}/link`, {
          body: { renderId: crypto.randomUUID() },
        })
      ).status,
    ).toBe(403);
    expect((await call(fakeSessions.reader, "/api/v1/dms/store", { body: {} })).status).toBe(403);
  });

  test("readers can list batches and cannot start or retry them", async () => {
    expect((await call(fakeSessions.reader, "/api/v1/batches")).status).toBe(200);
    expect((await call(fakeSessions.reader, "/api/v1/batches", { body: {} })).status).toBe(403);
    expect((await call(fakeSessions.reader, `/api/v1/batches/${crypto.randomUUID()}/retry`, { body: {} })).status).toBe(
      403,
    );
  });

  test("only admins run the installation test and register the context actions", async () => {
    const installation = `/api/v1/admin/dvelop/${fakeRepoId}/installation-test`;
    const extensions = `/api/v1/admin/dvelop/${fakeRepoId}/extensions`;
    const createId = `neoreport.${fakeRepoId}.create`;
    const editId = `neoreport.${fakeRepoId}.edit`;

    expect((await call(fakeSessions.writer, installation)).status).toBe(403);
    expect((await call(fakeSessions.reader, extensions, { body: {} })).status).toBe(403);

    const registered = await registerContextActions(fakeRepoId);
    expect(registered.status).toBe(200);
    expect(await registered.json()).toEqual({ extensions: [createId, editId] });
    expect(fake.state.extensions.get(createId)).toMatchObject({
      context: "DmsObjectDetailsContextAction",
      uriTemplate:
        "/neoreport/api/v1/dms/dvelop/client?repoId={repository.id}&docId={dmsobject.property_document_id}&mode=create",
      activationConditions: [
        { propertyId: "repository.id", operator: "or", values: [fakeRepoId] },
        { propertyId: "dmsobject.property_category", operator: "or", values: ["AKTE", "RECH"] },
      ],
    });
    expect(fake.state.extensions.get(editId)?.activationConditions).toContainEqual({
      propertyId: "dmsobject.type",
      operator: "or",
      values: ["Document"],
    });

    const report = await call(fakeSessions.admin, installation, { session: adminSession });
    expect(report.status).toBe(200);
    expect(await report.json()).toEqual({
      repository: { id: fakeRepoId, name: "Kundenarchiv" },
      sourceId: `/dms/r/${fakeRepoId}/source`,
      categories: 3,
      extensions: null,
      bindings: [
        { bindingId: "rechnung-ausgang", templateRepoId: "demo", templateId: "rechnung", problems: [], unmapped: [] },
        {
          bindingId: "rechnung-kopie",
          templateRepoId: "demo",
          templateId: "rechnung",
          problems: [],
          unmapped: ["Kundennummer", "created", "Kostenstelle"],
        },
      ],
    });
  });

  test("replaces repository-scoped context actions and reports a failed deletion", async () => {
    const otherRepo = "de4e4dc6-37f7-412a-b617-2fc76d9b0568";
    fake.state.repositoryIds.add(otherRepo);
    expect((await registerContextActions(fakeRepoId)).status).toBe(200);
    expect((await registerContextActions(otherRepo)).status).toBe(200);
    const otherCreate = `neoreport.${otherRepo}.create`;
    const otherAction = fake.state.extensions.get(otherCreate);
    expect(otherAction?.activationConditions).toContainEqual({
      propertyId: "repository.id",
      operator: "or",
      values: [otherRepo],
    });

    fake.state.failExtensionDelete = true;
    try {
      const failed = await registerContextActions(fakeRepoId);
      expect(failed.status).toBe(502);
      expect(await read(failed)).toMatchObject({ error: expect.stringContaining("failed with 403") });
    } finally {
      fake.state.failExtensionDelete = false;
    }

    const createId = `neoreport.${fakeRepoId}.create`;
    fake.state.extensions.delete(createId);
    expect((await registerContextActions(fakeRepoId)).status).toBe(200);
    expect(fake.state.extensions.get(createId)?.id).toBe(createId);
    expect(fake.state.extensions.get(otherCreate)).toBe(otherAction);
    expect(fake.state.extensions.size).toBe(4);
  });

  test("invalid bindings suspend only their own template source at sync", async () => {
    const dir = join(workDir, "other");
    const source = { ...demoSource, id: "other", url: dir };
    await $`git init --quiet -b main ${dir}`;
    const binding = { bindingId: "letter", templateId: "missing", sourceCategories: ["A"], targetCategory: "B" };
    const path = join(dir, "dms-bindings.json");
    await Bun.write(path, JSON.stringify([binding]));
    await $`git -C ${dir} add .`;
    await $`git -C ${dir} -c user.name=Test -c user.email=test@neoreport.local commit --quiet -m initial`;
    await loadTemplateRepo(source, join(workDir, "repo"));
    const report = await call(fakeSessions.admin, `/api/v1/admin/dvelop/${fakeRepoId}/installation-test`, {
      session: adminSession,
    });
    expect((await read<{ bindings: { problems: string[] }[] }>(report)).bindings.at(-1)?.problems).toContain(
      "Vorlage missing fehlt im Repository",
    );

    await Bun.write(path, JSON.stringify([binding, binding]));
    await $`git -C ${dir} -c user.name=Test -c user.email=test@neoreport.local commit --quiet -am duplicate`;
    await expect(loadTemplateRepo(source, join(workDir, "repo"))).rejects.toThrow("Duplicate d.velop bindingId");
    expect(templateRepos.has(source.id)).toBe(false);
    const response = await call(fakeSessions.writer, `${objects}/${fakeObjects.folder}/templates`);
    expect((await read<{ templates: unknown[] }>(response)).templates).toHaveLength(2);
  });
});

describe("create from a folder or a document", () => {
  test("offers both target categories of the invoice template for the customer file", async () => {
    const response = await call(fakeSessions.writer, `${objects}/${fakeObjects.folder}/templates`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      context: {
        repoId: fakeRepoId,
        objectId: fakeObjects.folder,
        isFolder: true,
        category: { id: "AKTE", name: "Kundenakte" },
        properties: [
          { label: "Aktenzeichen", value: "KD-2026-0042" },
          { label: "Kunde", value: "Hofmann Bau GmbH" },
          { label: "Kundennummer", value: "K-10233" },
        ],
      },
      templates: [
        {
          bindingId: "rechnung-ausgang",
          templateRepoId: "demo",
          templateId: "rechnung",
          title: "Ausgangsrechnung",
          templateTitle: "Rechnung",
          targetCategory: { id: "RECH", name: "Ausgangsrechnung" },
        },
        {
          bindingId: "rechnung-kopie",
          templateRepoId: "demo",
          templateId: "rechnung",
          title: "Kopie an Schriftverkehr",
          templateTitle: "Rechnung",
          targetCategory: { id: "KORR", name: "Schriftverkehr" },
        },
      ],
    });
    const internal = await read<{ templates: { bindingId: string }[] }>(
      await call(fakeSessions.writer, `${objects}/${fakeObjects.internalFolder}/templates`),
    );
    expect(internal.templates.map(({ bindingId }) => bindingId)).toEqual(["rechnung-kopie"]);
  });

  test("prefills from the folder and reports missing DMS fields and value lists", async () => {
    const response = await call(
      fakeSessions.writer,
      `${objects}/${fakeObjects.folder}/prefill?templateRepoId=demo&bindingId=rechnung-ausgang`,
    );

    expect(response.status).toBe(200);
    const prefill = await read(response);
    expect(prefill.payload).toEqual({ kunde: { name: "Hofmann Bau GmbH", kundennummer: "K-10233" } });
    expect(prefill.missing).toEqual([
      { label: "Rechnungsnummer", property: ".rechnung.nummer", message: "Bitte einen Wert angeben." },
    ]);
    expect(prefill.fields).toContainEqual({
      name: "Kostenstelle",
      path: "rechnung.kostenstelle",
      propertyId: "42",
      label: "Kostenstelle",
      internal: true,
    });
    expect(prefill.binding).toMatchObject({ bindingId: "rechnung-ausgang", targetCategory: { id: "RECH" } });

    const values = `/api/v1/dms/dvelop/${fakeRepoId}/valid-values`;
    const list = await call(fakeSessions.writer, `${values}/Kostenstelle`, {
      body: { templateRepoId: "demo", bindingId: "rechnung-ausgang" },
    });
    expect(await list.json()).toEqual({ values: ["4711", "4712", "4800"] });
    const free = await call(fakeSessions.writer, `${values}/title`, {
      body: { templateRepoId: "demo", bindingId: "rechnung-ausgang" },
    });
    expect(await free.json()).toEqual({ values: null });
    const unbound = await call(fakeSessions.writer, `${values}/Unbekannt`, {
      body: { templateRepoId: "demo", bindingId: "rechnung-ausgang" },
    });
    expect(unbound.status).toBe(404);
  });

  test("stores in the folder with link, retries without duplicate and tracks the render", async () => {
    const response = await store(fakeSessions.writer, {});
    expect(response.status).toBe(201);
    const stored = await read<Stored>(response);
    expect(stored).toEqual({
      renderId: expect.any(String),
      objectId: expect.stringMatching(/^D\d+$/),
      versionId: "1_1",
      href: `${dms.url.origin}/dms/r/${fakeRepoId}/o2m/${stored.objectId}`,
      linked: true,
    });
    expect(fake.state.children.get(fakeObjects.folder)?.has(stored.objectId)).toBe(true);
    expect(fake.state.objects.get(stored.objectId)).toMatchObject({
      category: "RECH",
      properties: {
        "31": ["Hofmann Bau GmbH"],
        "32": ["K-1"],
        "40": ["RE-2026-0001"],
        "41": ["2026-12-10"],
        "42": ["4711"],
      },
    });

    const count = fake.state.objects.size;
    const retry = await store(fakeSessions.writer, { renderId: stored.renderId });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ renderId: stored.renderId, objectId: stored.objectId });
    expect(fake.state.objects.size).toBe(count);

    const render = await call(fakeSessions.writer, `/api/v1/renders/${stored.renderId}`);
    expect(await render.json()).toMatchObject({
      target: "create",
      status: "succeeded",
      dms: "dvelop",
      dmsObjectId: stored.objectId,
      dmsVersionId: "1_1",
    });
  });

  test("stores from a document without implicit folder link and to a second target category", async () => {
    const fromDocument = await store(fakeSessions.writer, { contextDocId: fakeObjects.plainPdf });
    expect(fromDocument.status).toBe(201);
    const stored = await read<Stored>(fromDocument);
    expect(stored.linked).toBeUndefined();
    expect([...fake.state.children.values()].some((children) => children.has(stored.objectId))).toBe(false);

    const copy = await store(fakeSessions.writer, { bindingId: "rechnung-kopie" });
    expect(copy.status).toBe(201);
    const { objectId } = await read<Stored>(copy);
    expect(fake.state.objects.get(objectId)).toMatchObject({
      category: "KORR",
      properties: { "31": ["Hofmann Bau GmbH"], "40": ["RE-2026-0001"] },
    });
  });

  test("rejects a binding that does not match the context object", async () => {
    const response = await store(fakeSessions.writer, { contextDocId: fakeObjects.internalFolder });
    expect(response.status).toBe(422);
  });

  test("maps invalid value lists and missing required DMS fields to form fields", async () => {
    const invalid = await store(fakeSessions.writer, {
      payload: { ...invoice, rechnung: { ...invoice.rechnung, kostenstelle: "9999" } },
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toEqual({
      error: "DMS validation failed",
      details: [{ property: ".rechnung.kostenstelle", message: "Der Wert ist in der Werteliste nicht enthalten." }],
    });

    const { kostenstelle: _, ...withoutCostCenter } = invoice.rechnung;
    const missing = await store(fakeSessions.writer, { payload: { ...invoice, rechnung: withoutCostCenter } });
    expect(missing.status).toBe(422);
    expect((await read(missing)).details).toEqual([
      { property: ".rechnung.kostenstelle", message: "Bitte einen Wert angeben." },
    ]);
  });
});

describe("re-edit as new version", () => {
  test("loads the envelope with base version and stores a new version, a stale base answers 409", async () => {
    const created = await read<Stored>(await store(fakeSessions.writer, {}));
    const envelope = await call(fakeSessions.writer, `${objects}/${created.objectId}/envelope`);
    expect(envelope.status).toBe(200);
    const loaded = await read<{ baseVersionId: string; payload: unknown }>(envelope);
    expect(loaded).toMatchObject({
      templateRepoId: "demo",
      templateId: "rechnung",
      baseVersionId: "1_1",
      manifest: { templateRepoId: "demo", templateId: "rechnung" },
      bindings: [{ bindingId: "rechnung-ausgang", targetCategory: { id: "RECH" } }],
    });
    expect(loaded.payload).toMatchObject({ rechnung: { nummer: "RE-2026-0001" } });

    const version = {
      contextDocId: created.objectId,
      mode: "version",
      expectedVersion: loaded.baseVersionId,
      alterationText: "Kostenstelle korrigiert",
      internalChanges: ["rechnung.kostenstelle"],
      payload: { ...invoice, rechnung: { ...invoice.rechnung, nummer: "RE-V2", kostenstelle: "4800" } },
    };
    const updated = await store(fakeSessions.writer, version);
    expect(updated.status).toBe(201);
    expect(await updated.json()).toMatchObject({ objectId: created.objectId, versionId: "2_2" });
    expect(fake.state.objects.get(created.objectId)).toMatchObject({
      properties: { "42": ["4800"] },
      versions: [{ id: "1_1" }, { id: "2_2", alterationText: "Kostenstelle korrigiert" }],
    });

    const pinned = await call(
      fakeSessions.writer,
      `${objects}/${created.objectId}/prefill?templateRepoId=demo&bindingId=rechnung-ausgang&version=1_1`,
    );
    expect(await pinned.json()).toMatchObject({
      payload: { rechnung: { nummer: "RE-2026-0001", kostenstelle: "4800" } },
    });

    const stale = await store(fakeSessions.writer, version);
    expect(stale.status).toBe(409);
    expect(fake.state.objects.get(created.objectId)?.versions).toHaveLength(2);
  });

  test("a session that d.velop ends during the request points to d.velop instead of the OIDC sign-in", async () => {
    const { objectId } = await read<Stored>(await store(fakeSessions.writer, { renderId: crypto.randomUUID() }));
    fake.state.expireVersionRead = true;
    try {
      const response = await call(fakeSessions.writer, `${objects}/${objectId}/envelope`);
      expect(response.status).toBe(401);
      expect(response.headers.get("X-NeoReport-Login")).toBe("dvelop");
    } finally {
      fake.state.expireVersionRead = false;
    }
  });

  test("a PDF without NeoReport envelope answers 422", async () => {
    const response = await call(fakeSessions.writer, `${objects}/${fakeObjects.plainPdf}/envelope`);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The PDF has no NeoReport envelope" });

    const update = await store(fakeSessions.writer, {
      contextDocId: fakeObjects.plainPdf,
      mode: "version",
      expectedVersion: "1_1",
    });
    expect(update.status).toBe(422);
    expect(fake.state.objects.get(fakeObjects.plainPdf)?.versions).toHaveLength(1);
  });

  test("preserves corrected DMS properties when the fields have not changed", async () => {
    const created = await read<Stored>(await store(fakeSessions.writer, {}));
    const object = fake.state.objects.get(created.objectId)!;
    object.properties["42"] = ["4800"];
    object.properties["40"] = ["RE-CORRECTED"];

    const update = await store(fakeSessions.writer, {
      contextDocId: created.objectId,
      mode: "version",
      expectedVersion: "1_1",
    });
    expect(update.status).toBe(201);
    expect(object.properties["42"]).toEqual(["4800"]);
    expect(object.properties["40"]).toEqual(["RE-CORRECTED"]);

    const { kostenstelle: _, ...rechnung } = invoice.rechnung;
    const cleared = await store(fakeSessions.writer, {
      contextDocId: created.objectId,
      mode: "version",
      expectedVersion: "2_2",
      internalChanges: ["rechnung.kostenstelle"],
      payload: { ...invoice, rechnung },
    });
    expect(cleared.status).toBe(422);
    expect(await cleared.json()).toMatchObject({ details: [{ property: ".rechnung.kostenstelle" }] });
    expect(object.versions).toHaveLength(2);
  });

  test("a version requires the expected base version", async () => {
    const response = await store(fakeSessions.writer, { contextDocId: fakeObjects.plainPdf, mode: "version" });
    expect(response.status).toBe(422);
  });
});

describe("partial failure: file stored, folder link failed", () => {
  test("locks an uncertain write across retries and a new request ID", async () => {
    const renderId = crypto.randomUUID();
    const payload = { ...invoice, rechnung: { ...invoice.rechnung, nummer: "RE-UNCERTAIN" } };
    const count = fake.state.objects.size;
    fake.state.failWriteAfterSave = true;
    try {
      const response = await store(fakeSessions.writer, { renderId, payload });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ renderId, reason: "dms-review-required" });
    } finally {
      fake.state.failWriteAfterSave = false;
    }

    const retried = await store(fakeSessions.writer, { renderId, payload });
    expect(retried.status).toBe(409);
    expect(await retried.json()).toMatchObject({ renderId, reason: "dms-review-required" });
    const reopened = await store(fakeSessions.writer, { payload });
    expect(reopened.status).toBe(409);
    expect(await reopened.json()).toMatchObject({ renderId, reason: "dms-review-required" });
    expect(fake.state.objects.size).toBe(count + 1);
  });

  test("uses the committed document after a follow-up fails and rejects changes under its request ID", async () => {
    const renderId = crypto.randomUUID();
    const payload = { ...invoice, rechnung: { ...invoice.rechnung, nummer: "RE-COMMITTED" } };
    const count = fake.state.objects.size;
    fake.state.expireVersionRead = true;
    fake.state.ignoreCostCenter = true;
    const warnings = expect.arrayContaining([
      expect.objectContaining({
        property: ".rechnung.kostenstelle",
        label: "Kostenstelle",
        message: "Kostenstelle ignoriert",
      }),
    ]);
    let stored: Stored;
    try {
      const response = await store(fakeSessions.writer, { renderId, payload });
      expect(response.status).toBe(201);
      stored = await read<Stored>(response);
      expect(stored).toMatchObject({ renderId, objectId: expect.any(String), linked: false, warnings });
    } finally {
      fake.state.expireVersionRead = false;
      fake.state.ignoreCostCenter = false;
    }

    const retried = await store(fakeSessions.writer, { renderId, payload });
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({
      renderId,
      objectId: stored.objectId,
      href: stored.href,
      linked: false,
      warnings,
    });
    const changed = await store(fakeSessions.writer, { renderId });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ renderId, reason: "request-changed" });
    expect(fake.state.objects.size).toBe(count + 1);
  });

  test("reports linked false and repairs the link without storing the file again", async () => {
    fake.state.failLinks = true;
    const response = await store(fakeSessions.writer, {});
    expect(response.status).toBe(201);
    const stored = await read<Stored>(response);
    expect(stored).toMatchObject({ linked: false, linkError: "Keine Berechtigung zum Verknüpfen." });

    const link = `${objects}/${stored.objectId}/link`;
    expect((await call(fakeSessions.writer, link, { body: { renderId: stored.renderId } })).status).toBe(502);
    fake.state.failLinks = false;
    const count = fake.state.objects.size;
    const repaired = await call(fakeSessions.writer, link, { body: { renderId: stored.renderId } });
    expect(repaired.status).toBe(200);
    expect(await repaired.json()).toEqual({ linked: true });
    expect(fake.state.children.get(fakeObjects.folder)?.has(stored.objectId)).toBe(true);
    expect(fake.state.objects.size).toBe(count);

    const other = await call(fakeSessions.writer, `${objects}/${fakeObjects.plainPdf}/link`, {
      body: { renderId: stored.renderId },
    });
    expect(other.status).toBe(404);
  });
});

describe("untrusted input", () => {
  test("rejects foreign download links from the DMS", async () => {
    const created = await read<Stored>(await store(fakeSessions.writer, {}));
    fake.state.untrustedLinks = true;
    try {
      const response = await call(fakeSessions.writer, `${objects}/${created.objectId}/envelope`);
      expect(response.status).toBe(502);
      expect((await read<{ error: string }>(response)).error).toStartWith("Untrusted DMS link");
    } finally {
      fake.state.untrustedLinks = false;
    }
  });

  test("a failed store answers with the render id, the retry reuses it", async () => {
    fake.state.untrustedLinks = true;
    let failed: Response;
    try {
      failed = await store(fakeSessions.writer, {});
    } finally {
      fake.state.untrustedLinks = false;
    }
    expect(failed.status).toBe(502);
    const { renderId } = await read<{ renderId: string }>(failed);
    expect(renderId).toEqual(expect.any(String));

    const retry = await store(fakeSessions.writer, { renderId });
    expect(retry.status).toBe(201);
    expect(await retry.json()).toMatchObject({ renderId, linked: true });
  });

  test("rejects path injection in DMS ids", async () => {
    const response = await call(fakeSessions.writer, `${objects}/..%2F..%2Fidentityprovider/templates`);
    expect(response.status).toBe(404);
  });
});

test("an existing DMS identity can only move through an admin without moving local rights", async () => {
  const { renderId } = await read<Stored>(await store(fakeSessions.writer, {}));
  const historyPath = "/api/v1/renders/" + renderId;
  expect((await call(fakeSessions.writer, historyPath)).status).toBe(200);
  const [writer] = await database.select({ id: account.userId }).from(account).where(eq(account.accountId, "u-wim"));
  const { userId, session } = await platformSession("wim@dvelop.test");
  const body = { origin: dms.url.origin, id: "u-wim", userId };
  const current = await call(fakeSessions.writer, "/api/v1/me", { session });
  expect(await current.json()).toMatchObject({ dmsLink: { ...body, assigned: true } });
  expect((await call(fakeSessions.writer, "/api/v1/dms-link", { session, body })).status).toBe(409);
  const move = (cookie: string, previousUserId: string | null, patch: object = {}) =>
    call(undefined, "/api/v1/admin/dms-link", { session: cookie, body: { ...body, previousUserId, ...patch } });
  expect((await move(session, writer!.id)).status).toBe(403);
  expect((await move(adminSession, null)).status).toBe(409);
  expect((await move(adminSession, writer!.id, { origin: "https://other.invalid" })).status).toBe(409);
  expect((await move(adminSession, writer!.id, { id: "unknown" })).status).toBe(409);
  expect((await move(adminSession, writer!.id)).status).toBe(204);
  expect((await move(adminSession, writer!.id)).status).toBe(409);
  expect((await database.select().from(groupMember).where(eq(groupMember.userId, writer!.id))).length).toBeGreaterThan(
    0,
  );
  expect(await database.select().from(groupMember).where(eq(groupMember.userId, userId))).toEqual([]);
  expect(await (await call(fakeSessions.writer, "/api/v1/me")).json()).toMatchObject({
    name: "OIDC User",
    role: "member",
  });
  expect((await call(fakeSessions.writer, historyPath)).status).toBe(404);
  expect(await database.select({ userId: renders.userId }).from(renders).where(eq(renders.id, renderId))).toEqual([
    { userId: writer!.id },
  ]);
  expect(await database.select().from(auditEvent).where(eq(auditEvent.action, "dms.link.admin"))).toHaveLength(1);
});
