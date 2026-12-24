import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, migrateDatabase } from "@neoreport/shared/db";
import { groupMember, member } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { seedDemo } from "./dev-seed";
import { activeGroups, localGroupKeys, usableTemplate } from "./template-access";
import { loadTemplateRepo, preview, render, validatePayload } from "./templates";
import { membership } from "./membership";
import { confirmGroups } from "./oidc-groups";

test("the demo grants access by source and preserves revoked rights on restart", async () => {
  const env = parseEnv(process.env);
  const url = new URL(env.DATABASE_URL);
  const owner = createDatabase(url.href);
  const name = "neoreport_test_" + crypto.randomUUID().replaceAll("-", "");
  url.pathname = "/" + name;
  const db = createDatabase(url.href);
  const dir = await mkdtemp(join(tmpdir(), "neoreport-dev-"));
  try {
    await owner.$client.query(`CREATE DATABASE ${name}`);
    await migrateDatabase(db);
    const sources = await seedDemo(db, dir);
    const keys = await localGroupKeys(db);
    const repos = await Promise.all(sources.map((source) => loadTemplateRepo(source, dir, keys)));
    const alice = (await db.query.user.findFirst())!;
    expect(alice).toBeDefined();
    expect((await membership(alice.id, db))?.role).toBe("admin");
    const demo = repos.find((repo) => repo.source.id === "demo")!;
    const hr = repos.find((repo) => repo.source.id === "personal")!;
    const manual = await activeGroups(db, alice.id);
    expect(usableTemplate(demo, "rechnung", manual)).toBeDefined();
    const tour = usableTemplate(demo, "hafenfuehrung", manual)!;
    expect(tour).toBeDefined();
    const booking = await Bun.file(join(demo.dir, tour.path, "example.json")).json();
    expect(validatePayload(tour, booking, demo.validator)).toEqual([]);
    const pages = await preview(demo, tour, booking, true);
    expect(pages.map((page) => page.text)).toEqual([
      expect.stringContaining(booking.adresse[0]),
      expect.stringContaining("Programm"),
      expect.stringContaining(booking.ticket),
    ]);
    expect(usableTemplate(hr, "arbeitsvertrag", manual)).toBeUndefined();

    await confirmGroups(db, env.OIDC_ISSUER, "neoreport-dev-alice", ["HR-DE"], new Date(Date.now() + 60000));
    const groups = await activeGroups(db, alice.id);
    expect(groups.sources.get("personal")).toContain("oidc");
    const contract = usableTemplate(hr, "arbeitsvertrag", groups)!;
    expect(contract.title).toBe("Arbeitsvertrag");
    const example = await Bun.file(join(hr.dir, contract.path, "example.json")).json();
    expect((await render(hr, contract, example)).byteLength).toBeGreaterThan(0);

    await db.delete(groupMember);
    await db.update(member).set({ role: "member" });
    await seedDemo(db, dir);
    expect((await membership(alice.id, db))?.role).toBe("member");
    expect(await db.select().from(groupMember)).toHaveLength(0);
  } finally {
    await db.$client.end();
    await owner.$client.query(`DROP DATABASE IF EXISTS ${name}`);
    await owner.$client.end();
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
