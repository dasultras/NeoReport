import { afterAll } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { groupMember, localGroup } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { makeSignature } from "better-auth/crypto";
import { cloneDemo } from "./test-source";
import { loadTemplateRepo, render } from "./templates";

export async function setupDms() {
  const url = new URL(parseEnv(process.env).DATABASE_URL);
  const admin = createDatabase(url.href);
  const databaseName = `neoreport_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const workDir = await mkdtemp(join(tmpdir(), "neoreport-dms-"));
  await admin.$client.query(`CREATE DATABASE ${databaseName}`);
  url.pathname = `/${databaseName}`;
  process.env.DATABASE_URL = url.href;
  const { database } = await import("./db");
  const { app } = await import("./app");
  const { batchDms } = await import("./services");
  const { auth } = await import("./auth");
  afterAll(async () => {
    await database.$client.end();
    await admin.$client.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    await admin.$client.end();
    await rm(workDir, { recursive: true, force: true });
  });

  async function signIn(name: string) {
    const { internalAdapter, authCookies, secret } = await auth.$context;
    const user = await internalAdapter.createUser(
      { name, email: `${name}@example.test` },
      { method: "oauth", oauth: { providerId: "oidc" } },
    );
    const { token } = await internalAdapter.createSession(user.id);
    const signed = `${token}.${await makeSignature(token, secret)}`;
    return { userId: user.id, cookie: `${authCookies.sessionToken.name}=${encodeURIComponent(signed)}` };
  }

  await migrateDatabase(database);
  const writer = await signIn("writer");

  const colleague = await signIn("colleague");
  const denied = (await signIn("other")).cookie;
  const [group] = await database.insert(localGroup).values({ key: "hr", name: "Personal" }).returning();
  await database.insert(groupMember).values([writer, colleague].map(({ userId }) => ({ groupId: group!.id, userId })));

  const repo = await loadTemplateRepo(await cloneDemo(join(workDir, "source")), workDir);
  repo.access.clear();
  repo.access.set("templates/rechnung/access.json", { hr: ["use"] });
  const payload: Record<string, unknown> = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
  const pdf = await render(repo, repo.templates.get("rechnung")!, payload);
  return { database, app, batchDms, cookie: writer.cookie, colleague: colleague.cookie, denied, payload, pdf };
}
