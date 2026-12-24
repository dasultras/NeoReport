import { $ } from "bun";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@neoreport/shared/db";
import { account, groupMapping, groupMember, localGroup, member, user } from "@neoreport/shared/db/schema";
import { parseEnv, type TemplateSource } from "@neoreport/shared/env";
import { oidcIdentity } from "./oidc-groups";
import { provisionMembership } from "./membership";
import { cloneDemo, demoSource } from "./test-source";
import oidc from "../../../dev/oidc/config.json";

async function publishFixture(work: string, remote: string) {
  await $`git -C ${work} add -A`;
  await $`git -C ${work} -c user.name=NeoReport -c user.email=dev@neoreport.local commit --quiet -m "feat: seed demo templates"`;
  await $`git clone --quiet --bare ${work} ${remote}`;
}

export async function seedDemo(db: AppDatabase, dir: string): Promise<TemplateSource[]> {
  const demo = join(dir, "demo.git");
  const personal = join(dir, "personal.git");
  const sources = [
    { ...demoSource, url: pathToFileURL(demo).href },
    { id: "personal", name: "Personal", branch: "main", url: pathToFileURL(personal).href },
  ];
  const general = { key: "buero", name: "Büro" };
  const hr = { key: "personal", name: "Personalabteilung" };
  const demoExists = await Bun.file(join(demo, "HEAD")).exists();
  const personalExists = await Bun.file(join(personal, "HEAD")).exists();
  if (!demoExists || !personalExists) {
    const tmp = await mkdtemp(join(tmpdir(), "neoreport-demo-"));
    try {
      const work = join(tmp, "demo");
      await cloneDemo(work);
      if (!demoExists) {
        await cp(join(import.meta.dir, "../../../dev/hafenfuehrung"), join(work, "templates/hafenfuehrung"), {
          recursive: true,
        });
        await Bun.write(join(work, "access.json"), JSON.stringify({ grants: { [general.key]: ["use", "edit"] } }));
        await publishFixture(work, demo);
      }
      if (!personalExists) {
        const contracts = join(tmp, "personal");
        await $`git init --quiet -b main ${contracts}`;
        await cp(join(work, "fonts"), join(contracts, "fonts"), { recursive: true });
        await cp(
          join(import.meta.dir, "../../../dev/arbeitsvertrag"),
          join(contracts, "templates/vertraege/arbeitsvertrag"),
          { recursive: true },
        );
        await Bun.write(
          join(contracts, "templates/vertraege/access.json"),
          JSON.stringify({ grants: { [hr.key]: ["use", "edit", "publish"] } }),
        );
        await publishFixture(contracts, personal);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  if (await db.query.user.findFirst()) return sources;
  const { claims } = oidc.tokenCallbacks[0]!.requestMappings[0]!;
  const issuer = parseEnv({}).OIDC_ISSUER;
  const userId = claims.sub;
  await db.transaction(async (tx) => {
    await tx
      .insert(user)
      .values({ id: userId, name: claims.name, email: claims.email, emailVerified: claims.email_verified });
    await tx
      .insert(account)
      .values({ id: userId, userId, providerId: "oidc", accountId: oidcIdentity(issuer, userId) });
    await provisionMembership(tx, userId);
    await tx.update(member).set({ role: "admin" }).where(eq(member.userId, userId));
    const [office, personnel] = await tx.insert(localGroup).values([general, hr]).returning();
    await tx.insert(groupMember).values({ userId, groupId: office!.id });
    await tx.insert(groupMapping).values({ groupId: personnel!.id, issuer, externalGroup: claims.groups[0]! });
  });
  return sources;
}
