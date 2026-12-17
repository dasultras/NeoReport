import type { AppDatabase } from "@neoreport/shared/db";
import {
  account,
  groupProof,
  oidcChallenge,
  oidcSettings,
  session,
  mcpRevocation,
  oauthConsent,
  oauthAccessToken,
  oauthRefreshToken,
  verification,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";

export function configuredProvider() {
  const env = parseEnv(process.env);
  return {
    issuer: env.OIDC_ISSUER,
    discoveryUrl: env.OIDC_DISCOVERY_URL,
    clientId: env.OIDC_CLIENT_ID,
    encryptedSecret: null,
    revision: null,
    locked: env.OIDC_LOCKED,
  };
}

export async function oidcProvider(db: Pick<AppDatabase, "select">, id: "active" | "pending" = "active") {
  const configured = configuredProvider();
  if (configured.locked) return configured;
  const [stored] = await db.select().from(oidcSettings).where(eq(oidcSettings.id, id));
  if (!stored) {
    if (id === "pending") throw new Error("Missing pending provider");
    return configured;
  }
  return { ...stored, locked: false };
}

export async function authProvider(settings: Awaited<ReturnType<typeof oidcProvider>>) {
  const { issuer, clientId, discoveryUrl, encryptedSecret, revision } = settings;
  const env = parseEnv(process.env);
  if (!revision) return { issuer, clientId, discoveryUrl, revision, clientSecret: env.OIDC_CLIENT_SECRET };
  const key = env.BETTER_AUTH_SECRET;
  if (encryptedSecret && !key) throw new Error("Missing BETTER_AUTH_SECRET");
  const clientSecret = encryptedSecret && key ? await symmetricDecrypt({ key, data: encryptedSecret }) : undefined;
  return { issuer, clientId, discoveryUrl, revision, clientSecret };
}

export async function invalidateOidc(db: Pick<AppDatabase, "delete" | "update" | "insert">) {
  await db.delete(oauthAccessToken);
  await db.delete(oauthRefreshToken);
  const grants = await db
    .delete(oauthConsent)
    .returning({ userId: oauthConsent.userId, clientId: oauthConsent.clientId });
  const revoked = grants.flatMap(({ userId, clientId }) => (userId ? [{ userId, clientId }] : []));
  if (revoked.length) await db.insert(mcpRevocation).values(revoked).onConflictDoNothing();
  await db.delete(verification);
  await db.delete(session);
  await db.delete(groupProof);
  await db.delete(oidcChallenge);
  await db.delete(oidcSettings).where(eq(oidcSettings.id, "pending"));
  await db
    .update(account)
    .set({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    })
    .where(eq(account.providerId, "oidc"));
}

export async function syncOidcEnvironment(db: AppDatabase) {
  const { writeAudit } = await import("./admin-audit");
  const { locked, issuer, clientId, discoveryUrl } = configuredProvider();
  await db.transaction(async (tx) => {
    const [previous] = await tx.select().from(oidcSettings).where(eq(oidcSettings.id, "environment")).for("update");
    if (!locked && !previous) return;
    if (
      locked &&
      previous?.issuer === issuer &&
      previous.clientId === clientId &&
      previous.discoveryUrl === discoveryUrl
    )
      return;
    await invalidateOidc(tx);
    await tx.delete(oidcSettings).where(eq(oidcSettings.id, "environment"));
    if (locked) await tx.insert(oidcSettings).values({ id: "environment", issuer, clientId, discoveryUrl });
    await writeAudit(tx, {
      actorId: null,
      action: "oidc.switch",
      channel: "system",
      objectId: (await oidcProvider(tx)).issuer,
      outcome: "succeeded",
    });
  });
}

export function challengeDigest(token: string) {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}
