import type { AppDatabase } from "@neoreport/shared/db";
import {
  account,
  groupProof,
  member,
  organization,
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
import { and, eq, gt, isNotNull, sql } from "drizzle-orm";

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

type Provider = Pick<typeof oidcSettings.$inferSelect, "issuer" | "clientId" | "discoveryUrl">;

function sameProvider(a: Provider, b: Provider) {
  return a.issuer === b.issuer && a.clientId === b.clientId && a.discoveryUrl === b.discoveryUrl;
}

export async function oidcProvider(db: Pick<AppDatabase, "select">) {
  const configured = configuredProvider();
  if (configured.locked) return configured;
  const [stored] = await db.select().from(oidcSettings).where(eq(oidcSettings.id, "active"));
  return stored ? { ...stored, locked: false } : configured;
}

export async function pendingProvider(db: Pick<AppDatabase, "select">) {
  const [pending] = await db.select().from(oidcSettings).where(eq(oidcSettings.id, "pending"));
  if (!pending) return;
  const { OIDC_NEXT, OIDC_LOCKED } = parseEnv(process.env);
  if (OIDC_LOCKED && (!OIDC_NEXT || !sameProvider(pending, OIDC_NEXT))) return;
  return { ...pending, locked: OIDC_LOCKED };
}

export async function authProvider(settings: Awaited<ReturnType<typeof oidcProvider>>) {
  const { issuer, clientId, discoveryUrl, encryptedSecret, revision } = settings;
  const env = parseEnv(process.env);
  if (!revision) return { issuer, clientId, discoveryUrl, revision, clientSecret: env.OIDC_CLIENT_SECRET };
  if (settings.locked) return { issuer, clientId, discoveryUrl, revision, clientSecret: env.OIDC_NEXT_CLIENT_SECRET };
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

export async function verifiedLinks(db: Pick<AppDatabase, "select">, revision: string) {
  const { defaultOrganization } = await import("./rbac");
  return db
    .select({
      userId: oidcChallenge.userId,
      identity: oidcChallenge.identity,
      sessionId: session.id,
      roles: member.role,
    })
    .from(oidcChallenge)
    .innerJoin(member, eq(member.userId, oidcChallenge.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .leftJoin(
      session,
      and(
        eq(session.id, oidcChallenge.sessionId),
        eq(session.userId, oidcChallenge.userId),
        gt(session.expiresAt, sql`clock_timestamp()`),
      ),
    )
    .where(
      and(
        eq(organization.slug, defaultOrganization.slug),
        eq(oidcChallenge.purpose, "link"),
        eq(oidcChallenge.revision, revision),
        isNotNull(oidcChallenge.identity),
        gt(oidcChallenge.expiresAt, sql`clock_timestamp()`),
      ),
    );
}

export async function applyOidcLinks(
  tx: Pick<AppDatabase, "select" | "execute" | "insert">,
  revision: string,
  adminSession?: string,
) {
  const links = await verifiedLinks(tx, revision);
  if (
    !links.some(
      ({ sessionId, roles }) =>
        sessionId &&
        (!adminSession || sessionId === adminSession) &&
        roles.split(",").some((role) => role.trim() === "admin"),
    )
  )
    return false;
  await tx.execute(sql`LOCK TABLE ${account} IN SHARE ROW EXCLUSIVE MODE`);
  const existing = await tx
    .select({ identity: account.accountId, userId: account.userId })
    .from(account)
    .where(eq(account.providerId, "oidc"));
  const owners = new Map(existing.map((row) => [row.identity, row.userId]));
  const additions = [];
  for (const { userId, identity } of links) {
    if (!identity) return false;
    const assigned = owners.get(identity);
    if (assigned && assigned !== userId) return false;
    if (!assigned) additions.push({ id: crypto.randomUUID(), userId, providerId: "oidc", accountId: identity });
  }
  if (additions.length) await tx.insert(account).values(additions);
  return true;
}

export async function syncOidcEnvironment(db: AppDatabase) {
  const { writeAudit } = await import("./admin-audit");
  const { defaultOrganization } = await import("./rbac");
  const { locked, issuer, clientId, discoveryUrl } = configuredProvider();
  const active = { issuer, clientId, discoveryUrl };
  const { OIDC_NEXT: next } = parseEnv(process.env);
  if (next && sameProvider(active, next)) throw new Error("OIDC target must differ from the active provider");
  await db.transaction(async (tx) => {
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, defaultOrganization.slug))
      .for("update");
    const [previous] = await tx.select().from(oidcSettings).where(eq(oidcSettings.id, "environment")).for("update");
    if (!locked && !previous) return;
    const [pending] = await tx.select().from(oidcSettings).where(eq(oidcSettings.id, "pending")).for("update");
    const audit = (action: "oidc.switch" | "oidc.cancel" | "oidc.stage", objectId: string) =>
      writeAudit(tx, { actorId: null, channel: "system", outcome: "succeeded", action, objectId });
    if (locked && previous && sameProvider(previous, active)) {
      if (pending && next && sameProvider(pending, next)) return;
      if (pending) {
        await tx.delete(oidcChallenge).where(eq(oidcChallenge.revision, pending.revision));
        await tx.delete(oidcSettings).where(eq(oidcSettings.id, "pending"));
        await audit("oidc.cancel", pending.issuer);
      }
    } else {
      if (previous && pending) {
        if (!locked || !sameProvider(pending, active)) throw new Error("OIDC settings do not match the staged target");
        if (!(await applyOidcLinks(tx, pending.revision)))
          throw new Error("OIDC target requires a verified admin and unclaimed identities");
      }
      await invalidateOidc(tx);
      await tx.delete(oidcSettings).where(eq(oidcSettings.id, "environment"));
      if (locked) await tx.insert(oidcSettings).values({ id: "environment", ...active });
      await audit("oidc.switch", (await oidcProvider(tx)).issuer);
    }
    if (next) {
      await tx.insert(oidcSettings).values({ id: "pending", ...next });
      await audit("oidc.stage", next.issuer);
    }
  });
}

export function challengeDigest(token: string) {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}
