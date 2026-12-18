import { sign } from "hono/jwt";
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import {
  account,
  auditEvent,
  groupProof,
  member,
  session,
  oauthClient,
  oauthConsent,
  mcpRevocation,
  oidcChallenge,
  oidcSettings,
  verification,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { eq, or } from "drizzle-orm";
import { syncOidcEnvironment, oidcProvider } from "./oidc-provider";
import { oidcIdentity } from "./oidc-groups";

const url = new URL(parseEnv(process.env).DATABASE_URL);
const dbName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const owner = createDatabase(url.href);
url.pathname = "/" + dbName;
const adminPath = "/api/v1/admin/oidc";
let db: typeof import("./db").database;
let app: typeof import("./app").app;
let auth: typeof import("./auth").auth;

beforeAll(async () => {
  await owner.$client.query(`CREATE DATABASE ${dbName}`);
  process.env.DATABASE_URL = url.href;
  delete process.env.DMS_ADAPTER;
  for (const key of Object.keys(process.env)) if (key.startsWith("OIDC_")) delete process.env[key];
  process.env.BETTER_AUTH_URL = "http://localhost:5173";
  process.env.BETTER_AUTH_SECRET = crypto.randomUUID();
  ({ database: db } = await import("./db"));
  await migrateDatabase(db);
  ({ app } = await import("./app"));
  ({ auth } = await import("./auth"));
});

afterAll(async () => {
  await db?.$client.end();
  await owner.$client.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await owner.$client.end();
});

async function signIn(name: string, role = "admin") {
  const { internalAdapter, authCookies, secret } = await auth.$context;
  const user = await internalAdapter.createUser(
    { name, email: `${name}@example.test` },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  await db.update(member).set({ role }).where(eq(member.userId, user.id));
  const login = await internalAdapter.createSession(user.id);
  const cookie = `${authCookies.sessionToken.name}=${encodeURIComponent(`${login.token}.${await makeSignature(login.token, secret)}`)}`;
  await db.insert(account).values({
    id: user.id,
    userId: user.id,
    providerId: "oidc",
    accountId: oidcIdentity(parseEnv(process.env).OIDC_ISSUER, user.id),
  });
  return { id: user.id, cookie };
}

function request(cookie: string, body?: object, route = adminPath) {
  return app.request(route, {
    method: body ? "POST" : "GET",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
}

async function issueLink() {
  const child = Bun.spawn([process.execPath, "--no-env-file", "apps/api/src/admin-setup.ts"], {
    cwd: new URL("../../../", import.meta.url).pathname,
    env: { DATABASE_URL: url.href },
    stderr: "pipe",
  });
  const output = await new Response(child.stdout).text();
  const code = await child.exited;
  return code === 0 ? new URLSearchParams(new URL(output.trim()).hash.slice(1)).get("setup") : null;
}

test("only one OIDC member can redeem the current setup link, even across concurrent requests", async () => {
  const path = "/api/v1/admin/setup";
  const expired = await issueLink();
  expect(expired).toHaveLength(64);
  const a = await signIn("setup-a", "member");
  const b = await signIn("setup-b", "member");
  const claim = async (cookie: string, token: string | null) => (await request(cookie, { token }, path)).status;
  await db.update(verification).set({ expiresAt: new Date(0) });
  expect(await claim(a.cookie, expired)).toBe(403);
  const replaced = await issueLink();
  const ticket = await issueLink();
  expect(await claim(a.cookie, replaced)).toBe(403);
  expect(await claim("", ticket)).toBe(401);
  expect((await Promise.all([claim(a.cookie, ticket), claim(b.cookie, ticket)])).toSorted()).toEqual([204, 403]);
  expect(await claim(b.cookie, ticket)).toBe(403);
  expect(await issueLink()).toBeNull();
  const roles = (await db.select().from(member)).map((row) => row.role);
  expect(roles.filter((role) => role.split(",").includes("admin"))).toHaveLength(1);
  const audit = await db.select().from(auditEvent).where(eq(auditEvent.action, "role.assign"));
  expect(audit.filter((event) => event.outcome === "succeeded")).toHaveLength(1);
  expect(JSON.stringify(audit)).not.toContain(ticket!);
});

test("automatic setup requires the exact issuer and subject and stops after the first admin", async () => {
  const { claimAdmin } = await import("./admin-setup");
  const candidate = await signIn("candidate", "member");
  const other = await signIn("other-candidate", "member");
  await db.update(member).set({ role: "member" });
  const issuer = parseEnv(process.env).OIDC_ISSUER;
  try {
    process.env.OIDC_ISSUER = "https://different.example.test";
    process.env.BOOTSTRAP_ADMIN_SUBJECT = candidate.id;
    expect(await claimAdmin(db, candidate.id)).toBe(false);
    process.env.OIDC_ISSUER = issuer;
    expect(await claimAdmin(db, other.id)).toBe(false);
    expect(await claimAdmin(db, candidate.id)).toBe(true);
    process.env.BOOTSTRAP_ADMIN_SUBJECT = other.id;
    expect(await claimAdmin(db, other.id)).toBe(false);
  } finally {
    delete process.env.OIDC_ISSUER;
    delete process.env.BOOTSTRAP_ADMIN_SUBJECT;
  }
});

test("restricts provider changes to system admins and redacts staged secrets", async () => {
  const { cookie } = await signIn("owner");
  const staff = await signIn("staff", "member");
  const stage = { issuer: "https://next.example.test", clientId: "new", clientSecret: "sensitive" };
  expect((await request(staff.cookie, stage)).status).toBe(403);
  expect((await request(cookie, { ...stage, issuer: "http://169.254.169.254" })).status).toBe(400);
  expect((await request(cookie, stage)).status).toBe(204);
  const state = (await (await request(cookie)).json()) as { pending: { id: string } };
  expect(JSON.stringify(state)).not.toContain("sensitive");
  const [stored] = await db.select().from(oidcSettings).where(eq(oidcSettings.id, "pending"));
  expect(stored?.encryptedSecret).toBeTruthy();
  expect(stored?.encryptedSecret).not.toContain("sensitive");
  expect((await request(cookie, { activate: state.pending.id })).status).toBe(409);
  expect((await request(cookie, { cancel: state.pending.id })).status).toBe(204);
});

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let nonce: string | null;
let subject = "new-subject";
let tokenExchange: (() => Promise<void>) | undefined;
const provider = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req): Promise<Response> {
    const path = new URL(req.url).pathname;
    const profile = { sub: subject, email: "next-staff@example.test", email_verified: true, name: "Same email" };
    if (path === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        token_endpoint: issuer + "/token",
        authorization_endpoint: issuer + "/authorize",
        userinfo_endpoint: issuer + "/userinfo",
        jwks_uri: issuer + "/keys",
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (path === "/keys")
      return Response.json({
        keys: [{ ...publicKey.export({ format: "jwk" }), alg: "RS256", use: "sig", kid: "key" }],
      });
    if (path === "/token") {
      await tokenExchange?.();
      const now = Math.floor(Date.now() / 1000);
      const id_token = await sign(
        { ...profile, iss: issuer, aud: "new", iat: now, exp: now + 300, nonce },
        { ...privateKey.export({ format: "jwk" }), kid: "key" },
        "RS256",
      );
      return Response.json({ access_token: "access", token_type: "Bearer", id_token, expires_in: 300 });
    }
    if (path === "/userinfo") return Response.json(profile);
    return new Response(null, { status: 404 });
  },
});
const issuer: string = provider.url.origin;
afterAll(() => provider.stop(true));

async function authorize(cookie: string, body: object, route = "/api/auth/oidc-link") {
  const start = await request(cookie, body, route);
  expect(start.status).toBe(200);
  const authorization = new URL(((await start.json()) as { url: string }).url);
  expect(authorization.origin).toBe(issuer);
  nonce = authorization.searchParams.get("nonce");
  const state = authorization.searchParams.get("state");
  const stateCookie = start.headers
    .getSetCookie()
    .map((row) => row.split(";")[0])
    .join("; ");
  return (sessionCookie = cookie) =>
    request(sessionCookie + "; " + stateCookie, undefined, `/api/auth/callback/oidc?state=${state}&code=abc`);
}

test("binds a verified second login to the original session and local ID, revoking all old sessions and proofs", async () => {
  const admin = await signIn("next-admin");
  const staff = await signIn("next-staff", "member");
  subject = "new-subject";
  await db.insert(oauthClient).values({ id: "agent", clientId: "agent", redirectUris: [] });
  await db.insert(oauthConsent).values({
    id: "grant",
    clientId: "agent",
    userId: admin.id,
    scopes: ["openid", "templates:edit"],
    resources: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const original = parseEnv(process.env).OIDC_ISSUER;
  const identity = oidcIdentity(original, admin.id);
  await db
    .insert(groupProof)
    .values({ identity, issuer: original, groups: ["admin"], expiresAt: new Date(Date.now() + 300000) });
  expect((await request(admin.cookie, { issuer, clientId: "new" })).status).toBe(204);
  const { pending } = (await (await request(admin.cookie)).json()) as { pending: { id: string } };
  const wrongSession = await authorize(admin.cookie, { revision: pending.id });
  expect((await wrongSession(staff.cookie)).headers.get("location")).toContain("error");
  expect((await request(admin.cookie, { activate: pending.id })).status).toBe(409);
  subject = "staff-subject";
  const memberLink = await authorize(staff.cookie, { revision: pending.id });
  expect((await memberLink()).headers.get("location")).toContain("oidc=linked");
  const takeover = await authorize(admin.cookie, { revision: pending.id });
  expect((await takeover()).headers.get("location")).toContain("error");
  subject = "new-subject";
  const callback = await authorize(admin.cookie, { revision: pending.id });
  expect((await callback()).headers.get("location")).toContain("/verwaltung/zugaenge");
  expect(
    await db
      .select()
      .from(account)
      .where(eq(account.accountId, oidcIdentity(issuer, subject))),
  ).toHaveLength(0);
  expect((await request(admin.cookie, { activate: pending.id })).status).toBe(204);
  expect(await db.select().from(session)).toHaveLength(0);
  expect(await db.select().from(groupProof)).toHaveLength(0);
  expect(await db.select().from(oauthConsent)).toHaveLength(0);
  expect(await db.select().from(mcpRevocation)).toMatchObject([{ userId: admin.id, clientId: "agent" }]);
  expect(
    await db
      .select()
      .from(account)
      .where(eq(account.accountId, oidcIdentity(issuer, subject))),
  ).toMatchObject([{ userId: admin.id }]);
  expect(
    await db
      .select()
      .from(account)
      .where(eq(account.accountId, oidcIdentity(issuer, "staff-subject"))),
  ).toMatchObject([{ userId: staff.id }]);
  subject = "same-email-stranger";
  const stranger = await authorize("", { provider: "oidc", callbackURL: "/" }, "/api/auth/sign-in/social");
  expect((await stranger()).headers.get("location")).toContain("error");
  expect(await db.select().from(session)).toHaveLength(0);
  subject = "new-subject";
  const delayed = await authorize("", { provider: "oidc", callbackURL: "/" }, "/api/auth/sign-in/social");
  tokenExchange = async () => {
    await db.update(oidcSettings).set({ revision: crypto.randomUUID() }).where(eq(oidcSettings.id, "active"));
  };
  await delayed();
  tokenExchange = undefined;
  expect(await db.select().from(session)).toHaveLength(0);
  const login = await authorize("", { provider: "oidc", callbackURL: "/" }, "/api/auth/sign-in/social");
  expect((await login()).headers.get("location")).not.toContain("error");
  expect(await db.select().from(session)).toMatchObject([{ userId: admin.id }]);
  expect(await db.select().from(auditEvent).where(eq(auditEvent.action, "oidc.switch"))).toMatchObject([
    { actorId: admin.id },
  ]);
});

async function issue(id: string) {
  const child = Bun.spawn([process.execPath, "--no-env-file", "apps/api/src/oidc-recover.ts", "--user-id", id], {
    env: { DATABASE_URL: url.href },
    cwd: new URL("../../../", import.meta.url).pathname,
    stderr: "pipe",
  });
  const output = await new Response(child.stdout).text();
  return { code: await child.exited, output, stderr: await new Response(child.stderr).text() };
}

test("issues single-use, audited CLI recovery only to admins and rejects a different user's subject", async () => {
  const existing = await signIn("recovery");
  const nonAdmin = await signIn("member", "member");
  await db
    .insert(oidcSettings)
    .values({ id: "active", issuer, clientId: "new", discoveryUrl: issuer + "/.well-known/openid-configuration" })
    .onConflictDoNothing();
  subject = "taken";
  await db
    .insert(account)
    .values({ id: "other-user", providerId: "oidc", accountId: oidcIdentity(issuer, subject), userId: nonAdmin.id });
  expect((await issue(nonAdmin.id)).code).not.toBe(0);
  const expired = await issue(existing.id);
  await db
    .update(oidcChallenge)
    .set({ expiresAt: new Date(0) })
    .where(eq(oidcChallenge.userId, existing.id));
  const expiredToken = new URLSearchParams(new URL(expired.output.trim()).hash.slice(1)).get("recovery");
  expect((await request("", { recovery: expiredToken }, "/api/auth/oidc-link")).status).toBe(403);
  const ticket = await issue(existing.id);
  expect(ticket.code, ticket.stderr).toBe(0);
  const recovery = new URLSearchParams(new URL(ticket.output.trim()).hash.slice(1)).get("recovery");
  expect(recovery).toHaveLength(64);
  const callback = await authorize("", { recovery });
  expect((await request("", { recovery }, "/api/auth/oidc-link")).status).toBe(403);
  expect((await callback()).headers.get("location")).toContain("error");
  const second = await issue(existing.id);
  subject = "fresh-recovery";
  const fresh = await authorize("", {
    recovery: new URLSearchParams(new URL(second.output.trim()).hash.slice(1)).get("recovery"),
  });
  expect((await fresh()).headers.get("location")).toEndWith("/anmelden");
  expect(
    await db
      .select()
      .from(account)
      .where(eq(account.accountId, oidcIdentity(issuer, subject))),
  ).toMatchObject([{ userId: existing.id }]);
  const audit = await db
    .select()
    .from(auditEvent)
    .where(or(eq(auditEvent.actorId, existing.id), eq(auditEvent.objectId, existing.id)))
    .orderBy(auditEvent.createdAt);
  expect(audit.map((row) => [row.action, row.outcome])).toEqual([
    ["oidc.recovery.issue", "succeeded"],
    ["oidc.recovery.issue", "succeeded"],
    ["oidc.recovery.redeem", "failed"],
    ["oidc.recovery.issue", "succeeded"],
    ["oidc.recovery.redeem", "succeeded"],
  ]);
  expect(JSON.stringify(audit)).not.toContain(recovery!);
});

test("an environment override and its removal each invalidate old sessions and external proofs", async () => {
  const { id } = await signIn("environment");
  const active = await oidcProvider(db);
  const proof = {
    identity: oidcIdentity(active.issuer, id),
    issuer: active.issuer,
    groups: ["admin"],
    expiresAt: new Date(Date.now() + 300000),
  };
  await db.insert(groupProof).values(proof);
  process.env.OIDC_ISSUER = "https://corporate.example.test";
  try {
    await syncOidcEnvironment(db);
    expect(await oidcProvider(db)).toMatchObject({ locked: true, issuer: "https://corporate.example.test" });
    expect(await db.select().from(session)).toHaveLength(0);
    expect(await db.select().from(groupProof)).toHaveLength(0);
    await signIn("corporate");
    await syncOidcEnvironment(db);
    expect(await db.select().from(session)).toHaveLength(1);
    await db.insert(groupProof).values(proof);
  } finally {
    delete process.env.OIDC_ISSUER;
  }
  await syncOidcEnvironment(db);
  expect(await oidcProvider(db)).toMatchObject({ locked: false, issuer: active.issuer });
  expect(await db.select().from(session)).toHaveLength(0);
  expect(await db.select().from(groupProof)).toHaveLength(0);
});

test("links accounts under a locked provider and activates only the verified deployment target", async () => {
  const current = { OIDC_ISSUER: "https://old.example.test", OIDC_CLIENT_ID: "old" };
  const target = { OIDC_NEXT_ISSUER: issuer, OIDC_NEXT_CLIENT_ID: "new", OIDC_NEXT_CLIENT_SECRET: "private" };
  Object.assign(process.env, current, target);
  try {
    await syncOidcEnvironment(db);
    const admin = await signIn("deployment-admin");
    const staff = await signIn("deployment-member", "member");
    const settings = async () => (await (await request(admin.cookie)).json()) as { pending: { id: string } };
    const activate = () => {
      for (const key of Object.keys(target)) delete process.env[key];
      Object.assign(process.env, { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "new", OIDC_CLIENT_SECRET: "private" });
    };
    const first = await settings();
    expect(first).toMatchObject({ locked: true, issuer: current.OIDC_ISSUER, pending: { issuer, linked: 0 } });
    expect(JSON.stringify(first)).not.toContain("private");
    expect(await db.query.oidcSettings.findFirst({ where: eq(oidcSettings.id, "pending") })).toMatchObject({
      encryptedSecret: null,
    });
    expect((await request(admin.cookie, { cancel: first.pending.id })).status).toBe(409);
    expect((await request(admin.cookie, { activate: first.pending.id })).status).toBe(409);
    subject = "deployment-staff";
    const staffProof = await authorize(staff.cookie, { revision: first.pending.id });
    expect((await staffProof()).headers.get("location")).toContain("oidc=linked");
    await syncOidcEnvironment(db);
    expect(await settings()).toMatchObject({ pending: { id: first.pending.id, linked: 1 } });

    activate();
    await expect(syncOidcEnvironment(db)).rejects.toThrow("admin");
    Object.assign(process.env, current, target);
    delete process.env.OIDC_CLIENT_SECRET;
    subject = "deployment-admin";
    const adminProof = await authorize(admin.cookie, { revision: first.pending.id });
    expect((await adminProof()).headers.get("location")).toContain("/verwaltung/zugaenge");
    expect(await settings()).toMatchObject({ pending: { linked: 2, verified: true } });

    activate();
    process.env.OIDC_DISCOVERY_URL = issuer + "/different";
    await expect(syncOidcEnvironment(db)).rejects.toThrow("target");
    delete process.env.OIDC_DISCOVERY_URL;
    await db.update(member).set({ role: "member" }).where(eq(member.userId, admin.id));
    await expect(syncOidcEnvironment(db)).rejects.toThrow("admin");
    await db.update(member).set({ role: "member,admin" }).where(eq(member.userId, admin.id));
    await db
      .update(session)
      .set({ expiresAt: new Date(0) })
      .where(eq(session.userId, admin.id));
    await expect(syncOidcEnvironment(db)).rejects.toThrow("admin");
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() + 300000) })
      .where(eq(session.userId, admin.id));
    await syncOidcEnvironment(db);
    expect(await db.select().from(session)).toHaveLength(0);
    expect(await db.select().from(oidcChallenge)).toHaveLength(0);
    const claims = await db
      .select({ identity: account.accountId, id: account.userId })
      .from(account)
      .where(or(eq(account.userId, admin.id), eq(account.userId, staff.id)));
    expect(claims).toContainEqual({ identity: oidcIdentity(issuer, "deployment-admin"), id: admin.id });
    expect(claims).toContainEqual({ identity: oidcIdentity(issuer, "deployment-staff"), id: staff.id });
  } finally {
    for (const key of [...Object.keys(current), ...Object.keys(target), "OIDC_CLIENT_SECRET", "OIDC_DISCOVERY_URL"])
      delete process.env[key];
  }
});

test("replacing or cancelling the environment target invalidates links without signing users out", async () => {
  const config = {
    OIDC_ISSUER: "https://current.example.test",
    OIDC_CLIENT_ID: "old",
    OIDC_NEXT_ISSUER: issuer,
    OIDC_NEXT_CLIENT_ID: "new",
  };
  Object.assign(process.env, config);
  try {
    await syncOidcEnvironment(db);
    const admin = await signIn("cancel-admin");
    const pending = async () => db.query.oidcSettings.findFirst({ where: eq(oidcSettings.id, "pending") });
    const first = await pending();
    expect(first).toBeDefined();
    subject = "cancel-admin";
    const proof = await authorize(admin.cookie, { revision: first?.revision });
    expect((await proof()).headers.get("location")).toContain("/verwaltung/zugaenge");
    process.env.OIDC_NEXT_CLIENT_ID = "replacement";
    await syncOidcEnvironment(db);
    expect(await db.select().from(oidcChallenge)).toHaveLength(0);
    expect((await pending())?.revision).not.toBe(first?.revision);
    expect((await request(admin.cookie, { revision: first?.revision }, "/api/auth/oidc-link")).status).toBe(403);
    delete process.env.OIDC_NEXT_CLIENT_ID;
    delete process.env.OIDC_NEXT_ISSUER;
    await syncOidcEnvironment(db);
    expect(await pending()).toBeUndefined();
    expect((await request(admin.cookie)).status).toBe(200);
  } finally {
    for (const key of Object.keys(config)) delete process.env[key];
  }
});
