import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { oidcChallenge, organization } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq, ne } from "drizzle-orm";
import { database } from "./db";
import { writeAudit } from "./audit";
import { challengeDigest } from "./oidc-provider";
import { defaultOrganization, membership } from "./membership";

const { values } = parseArgs({ options: { "user-id": { type: "string" } } });
const userId = values["user-id"];
if (!userId || userId.includes("\0")) throw new Error("Usage: bun run admin:recover --user-id ID");
const env = parseEnv(process.env);
const path = env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "";
const token = randomBytes(32).toString("hex");
try {
  const issued = await database.transaction(async (tx) => {
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, defaultOrganization.slug))
      .for("update");
    const allowed = (await membership(userId, tx))?.role === "admin";
    await writeAudit(tx, {
      actorId: null,
      action: "oidc.recovery.issue",
      objectId: userId,
      channel: "system",
      outcome: allowed ? "succeeded" : "failed",
    });
    if (!allowed) return false;
    await tx.delete(oidcChallenge).where(and(eq(oidcChallenge.userId, userId), ne(oidcChallenge.purpose, "link")));
    await tx.insert(oidcChallenge).values({
      digest: challengeDigest(token),
      userId,
      purpose: "recovery",
      expiresAt: new Date(Date.now() + 300000),
    });
    return true;
  });
  if (!issued) throw new Error("Recovery requires an existing system administrator");
  console.log(new URL(path + "/anmelden#recovery=" + token, env.BETTER_AUTH_URL).href);
} finally {
  await database.$client.end();
}
