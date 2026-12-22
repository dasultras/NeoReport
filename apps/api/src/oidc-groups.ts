import type { AppDatabase } from "@neoreport/shared/db";
import {
  account,
  groupMapping,
  groupProof,
  member,
  localGroup,
  oidcChallenge,
  oidcSettings,
} from "@neoreport/shared/db/schema";
import { configuredProvider } from "./oidc-provider";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { z } from "@hono/zod-openapi";

export async function pruneGroupProofs(db: AppDatabase) {
  await db.delete(oidcChallenge).where(lte(oidcChallenge.expiresAt, sql`now()`));
  await db.delete(groupProof).where(lte(groupProof.expiresAt, sql`now()`));
}

export function oidcIdentity(issuer: string, subject: string): string {
  return JSON.stringify([issuer, subject]);
}

export function currentOidcIdentity(identity: string, configuredIssuer: string) {
  return identity.startsWith("[" + JSON.stringify(configuredIssuer) + ",");
}

export async function confirmGroups(
  db: AppDatabase,
  issuer: string,
  subject: string,
  claim: unknown,
  expiry: Date | undefined,
) {
  const groups = z.array(z.string().min(1)).safeParse(claim);
  if (!groups.success) return;
  const identity = oidcIdentity(issuer, subject);
  const row = { issuer, groups: groups.data, expiresAt: expiry ?? new Date(0) };
  await db
    .insert(groupProof)
    .values({ identity, ...row })
    .onConflictDoUpdate({ target: groupProof.identity, set: row });
}

function activeIssuer(db: Pick<AppDatabase, "select">) {
  const { issuer, locked } = configuredProvider();
  const active = db.select({ issuer: oidcSettings.issuer }).from(oidcSettings).where(eq(oidcSettings.id, "active"));
  return locked ? sql`${issuer}::text` : sql`coalesce((${active}),${issuer})`;
}

export function oidcMembers(db: Pick<AppDatabase, "select">, userId?: string) {
  return db
    .select({ userId: account.userId })
    .from(account)
    .innerJoin(member, eq(member.userId, account.userId))
    .where(
      and(
        eq(account.providerId, "oidc"),
        sql`starts_with(${account.accountId}, '[' || to_json(${activeIssuer(db)})::text || ',')`,
        userId !== undefined ? eq(account.userId, userId) : undefined,
      ),
    );
}

export function externalMemberships(db: Pick<AppDatabase, "select">, userId?: string) {
  return db
    .select({
      key: localGroup.key,
      userId: account.userId,
      groupId: groupMapping.groupId,
      issuer: groupMapping.issuer,
      externalGroup: groupMapping.externalGroup,
      expiresAt: groupProof.expiresAt,
    })
    .from(account)
    .innerJoin(member, eq(member.userId, account.userId))
    .innerJoin(groupProof, eq(groupProof.identity, account.accountId))
    .innerJoin(
      groupMapping,
      and(eq(groupMapping.issuer, groupProof.issuer), sql`${groupMapping.externalGroup} = ANY(${groupProof.groups})`),
    )
    .innerJoin(localGroup, eq(localGroup.id, groupMapping.groupId))
    .where(
      and(
        eq(account.providerId, "oidc"),
        eq(groupProof.issuer, activeIssuer(db)),
        gt(groupProof.expiresAt, sql`clock_timestamp()`),
        userId !== undefined ? eq(account.userId, userId) : undefined,
      ),
    );
}
