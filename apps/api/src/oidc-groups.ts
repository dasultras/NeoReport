import type { AppDatabase } from "@neoreport/shared/db";
import { account, groupMapping, groupProof, member, localGroup } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { z } from "@hono/zod-openapi";

const configuredIssuer = parseEnv(process.env).OIDC_ISSUER;

export async function pruneGroupProofs(db: AppDatabase) {
  await db.delete(groupProof).where(lte(groupProof.expiresAt, sql`now()`));
}

export function oidcIdentity(issuer: string, subject: string): string {
  return JSON.stringify([issuer, subject]);
}

export function currentOidcIdentity(identity: string) {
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
        eq(groupProof.issuer, configuredIssuer),
        gt(groupProof.expiresAt, sql`now()`),
        userId !== undefined ? eq(account.userId, userId) : undefined,
      ),
    );
}
