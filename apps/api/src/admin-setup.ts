import { randomBytes } from "node:crypto";
import type { AppDatabase } from "@neoreport/shared/db";
import { account, member, organization, verification } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq, gt, sql } from "drizzle-orm";
import { writeAudit } from "./admin-audit";
import { oidcIdentity, oidcMembers } from "./oidc-groups";
import { challengeDigest, oidcProvider } from "./oidc-provider";
import { defaultOrganization } from "./rbac";

const setupId = "neoreport-admin-setup";

async function unclaimedOrganization(tx: Pick<AppDatabase, "select">) {
  const [org] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, defaultOrganization.slug))
    .for("update");
  if (!org) return;
  const [admin] = await tx
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, org.id), sql`'admin' = ANY(string_to_array(${member.role}, ','))`))
    .limit(1);
  return admin ? undefined : org.id;
}

export async function claimAdmin(db: AppDatabase, userId: string, token?: string) {
  const { BOOTSTRAP_ADMIN_SUBJECT: subject, OIDC_ISSUER: issuer } = parseEnv(process.env);
  if (subject) {
    if (token) return false;
    const match = await db.query.account.findFirst({
      columns: { id: true },
      where: and(
        eq(account.userId, userId),
        eq(account.providerId, "oidc"),
        eq(account.accountId, oidcIdentity(issuer, subject)),
      ),
    });
    if (!match) return false;
  } else if (!token) return false;

  return db.transaction(async (tx) => {
    const organizationId = await unclaimedOrganization(tx);
    if (!organizationId || !(await oidcMembers(tx, userId).for("share")).length) return false;
    if (token) {
      const current = await oidcProvider(tx);
      const [ticket] = await tx
        .delete(verification)
        .where(
          and(
            eq(verification.id, setupId),
            eq(verification.identifier, setupId + ":" + current.issuer),
            eq(verification.value, challengeDigest(token)),
            gt(verification.expiresAt, sql`clock_timestamp()`),
          ),
        )
        .returning({ id: verification.id });
      if (!ticket) return false;
    }
    const [changed] = await tx
      .update(member)
      .set({ role: sql`${member.role} || ',admin'` })
      .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
      .returning({ role: member.role });
    if (!changed) throw new Error("Missing membership");
    await writeAudit(tx, {
      actorId: token ? userId : null,
      channel: token ? "browser" : "system",
      action: "role.assign",
      objectId: JSON.stringify({
        assign: userId,
        roles: changed.role.split(","),
        setup: token ? "link" : "environment",
      }),
      outcome: "succeeded",
    });
    return true;
  });
}

if (import.meta.main) {
  const env = parseEnv(process.env);
  if (env.BOOTSTRAP_ADMIN_SUBJECT) throw new Error("First administrator configured by environment");
  const { database } = await import("./db");
  const token = randomBytes(32).toString("hex");
  try {
    await database.transaction(async (tx) => {
      await tx
        .insert(organization)
        .values({ id: crypto.randomUUID(), ...defaultOrganization, createdAt: new Date() })
        .onConflictDoNothing();
      if (!(await unclaimedOrganization(tx))) throw new Error("An administrator already exists");
      const ticket = {
        identifier: setupId + ":" + (await oidcProvider(tx)).issuer,
        value: challengeDigest(token),
        expiresAt: new Date(Date.now() + 300000),
      };
      await tx
        .insert(verification)
        .values({ id: setupId, ...ticket })
        .onConflictDoUpdate({ target: verification.id, set: ticket });
    });
    const path = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "";
    console.log(new URL(path + "/anmelden#setup=" + token, env.BETTER_AUTH_URL).href);
  } finally {
    await database.$client.end();
  }
}
