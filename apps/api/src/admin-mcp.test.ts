import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { auditEvent, member, oauthClient, oauthConsent } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";

const databaseUrl = new URL(parseEnv(process.env).DATABASE_URL);
const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
const ownerDatabase = createDatabase(databaseUrl.href);
const origin = "http://localhost:5173";
const grants = "/api/v1/admin/mcp-access";
let database: typeof import("./db").database;
let app: typeof import("./app").app;
let auth: typeof import("./auth").auth;

beforeAll(async () => {
  await ownerDatabase.$client.query(`CREATE DATABASE ${databaseName}`);
  databaseUrl.pathname = `/${databaseName}`;
  process.env.DATABASE_URL = databaseUrl.href;
  process.env.BETTER_AUTH_URL = origin;
  ({ database } = await import("./db"));
  await migrateDatabase(database);
  ({ app } = await import("./app"));
  ({ auth } = await import("./auth"));
});

afterAll(async () => {
  await database?.$client.end();
  await ownerDatabase.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  await ownerDatabase.$client.end();
});

async function sessionCookie(userId: string): Promise<string> {
  const { internalAdapter, authCookies, secret } = await auth.$context;
  const session = await internalAdapter.createSession(userId);
  const signed = `${session.token}.${await makeSignature(session.token, secret)}`;
  return `${authCookies.sessionToken.name}=${encodeURIComponent(signed)}`;
}

test("revoking a legacy MCP grant leaves the same client's other grant active after re-consent", async () => {
  const { internalAdapter } = await auth.$context;
  const alice = await internalAdapter.createUser(
    { name: "Alice", email: "alice@example.test" },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  const bob = await internalAdapter.createUser(
    { name: "Bob", email: "bob@example.test" },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  await database.update(member).set({ role: "admin" }).where(eq(member.userId, bob.id));
  const cookie = await sessionCookie(bob.id);

  const clientId = "shared-client";
  await database.insert(oauthClient).values({ id: "client", clientId, name: "Test Agent", redirectUris: [] });
  const consent = {
    clientId,
    scopes: ["openid", "templates:edit"],
    resources: [`${origin}/api/mcp`],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await database.insert(oauthConsent).values([
    { ...consent, id: "alice-grant", userId: alice.id },
    { ...consent, id: "bob-grant", userId: bob.id },
  ]);

  const listed = await app.request(grants, { headers: { Cookie: cookie } });
  expect(listed.status).toBe(200);
  expect(listed.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await listed.json()).toContainEqual({
    id: "alice-grant",
    userId: alice.id,
    userName: "Alice",
    clientId,
    clientName: "Test Agent",
    scopes: ["openid", "templates:edit"],
    createdAt: consent.createdAt.toISOString(),
  });

  async function legacyToken(userId: string, scope = "openid templates:edit") {
    const { token } = await auth.api.signJWT({
      body: { payload: { scope, sub: userId, azp: clientId, aud: `${origin}/api/mcp`, iss: `${origin}/api/auth` } },
    });
    return token;
  }

  function mcp(token: string) {
    return app.request("/api/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  }

  const insufficient = await mcp(await legacyToken(alice.id, "openid"));
  expect(insufficient.status).toBe(403);
  expect(insufficient.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"');
  expect(insufficient.headers.get("WWW-Authenticate")).toContain("templates:edit");
  const aliceToken = await legacyToken(alice.id);
  const bobToken = await legacyToken(bob.id);
  expect((await mcp(aliceToken)).status).toBe(200);
  await database
    .update(oauthConsent)
    .set({ scopes: ["openid"] })
    .where(eq(oauthConsent.id, "alice-grant"));
  expect((await mcp(aliceToken)).status).toBe(401);
  await database.update(oauthConsent).set({ scopes: consent.scopes }).where(eq(oauthConsent.id, "alice-grant"));
  const revoked = await app.request(`${grants}/alice-grant`, { method: "DELETE", headers: { Cookie: cookie } });
  expect(revoked.status).toBe(204);
  expect(await database.select().from(auditEvent).where(eq(auditEvent.action, "mcp.revoke"))).toMatchObject([
    { actorId: bob.id, outcome: "succeeded", objectId: "alice-grant" },
  ]);
  const denied = await mcp(aliceToken);
  expect(denied.status).toBe(401);
  expect(denied.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
  await database.insert(oauthConsent).values({ ...consent, id: "new-alice-grant", userId: alice.id });
  expect((await app.request(`${grants}/alice-grant`, { method: "DELETE", headers: { Cookie: cookie } })).status).toBe(
    404,
  );
  expect((await mcp(aliceToken)).status).toBe(401);
  expect((await mcp(bobToken)).status).toBe(200);
  await database.delete(member).where(eq(member.userId, bob.id));
  expect((await mcp(bobToken)).status).toBe(403);
});

test("audits an MCP consent only after the user accepts authorization", async () => {
  const { internalAdapter } = await auth.$context;
  const person = await internalAdapter.createUser(
    { name: "MCP user", email: "mcp-user@example.test" },
    { method: "oauth", oauth: { providerId: "oidc" } },
  );
  const cookie = await sessionCookie(person.id);
  const redirectUri = `${origin}/agent-callback`;
  const clientId = "consent-client";
  await database.insert(oauthClient).values({
    id: clientId,
    clientId,
    name: "Test Agent",
    redirectUris: [redirectUri],
    tokenEndpointAuthMethod: "none",
  });
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid",
    code_challenge: createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorization = await app.request(`/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } });
  expect(authorization.status).toBe(302);
  const consent = new URL(authorization.headers.get("Location")!, origin);
  expect(consent.pathname).toBe("/zugriff");

  function decide(accept: boolean) {
    return app.request("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ accept, oauth_query: consent.search.slice(1) }),
    });
  }

  const denied = await decide(false);
  expect(denied.status).toBe(200);
  expect(await database.select().from(auditEvent).where(eq(auditEvent.action, "mcp.authorize"))).toEqual([]);
  const allowed = await decide(true);
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toMatchObject({ url: expect.stringMatching(/[?&]code=[^&]+/) });
  const [grant] = await database.select().from(oauthConsent).where(eq(oauthConsent.clientId, clientId));
  expect(grant?.id).toBeTruthy();
  expect(await database.select().from(auditEvent).where(eq(auditEvent.action, "mcp.authorize"))).toMatchObject([
    { actorId: person.id, channel: "mcp", outcome: "succeeded", objectId: grant?.id },
  ]);
});
