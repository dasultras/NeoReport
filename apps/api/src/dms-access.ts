import { defaultOrganization } from "./membership";
import { z } from "@hono/zod-openapi";
import { writeAudit } from "./audit";
import { decode } from "hono/jwt";
import { oidcProvider } from "./oidc-provider";
import { currentOidcIdentity, oidcIdentity } from "./oidc-groups";
import type { AppDatabase } from "@neoreport/shared/db";
import {
  account,
  member,
  organization,
  dmsIdentity,
  dmsGroupMapping,
  dmsLogin,
  localGroup,
} from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq } from "drizzle-orm";

const env = parseEnv(process.env);
export const dmsOrigin = env.DMS_ADAPTER === "dvelop" ? new URL(env.DVELOP_BASE_URL).origin : undefined;

export async function loginPolicy(db: AppDatabase) {
  if (!dmsOrigin || env.DMS_ADAPTER !== "dvelop") return;
  const override = env.DVELOP_REQUIRE_OIDC;
  const stored =
    override === undefined ? await db.query.dmsLogin.findFirst({ where: eq(dmsLogin.origin, dmsOrigin) }) : undefined;
  return { origin: dmsOrigin, requireOidc: override ?? stored?.requireOidc ?? false, locked: override !== undefined };
}

export async function dmsMappings(db: AppDatabase) {
  if (!dmsOrigin) return [];
  return db
    .select({ id: localGroup.id, key: localGroup.key, groups: dmsGroupMapping.groups })
    .from(dmsGroupMapping)
    .innerJoin(localGroup, eq(localGroup.id, dmsGroupMapping.groupId))
    .where(eq(dmsGroupMapping.origin, dmsOrigin));
}

export const linkRequest = z.strictObject({ origin: z.string(), id: z.string().min(1), userId: z.string().min(1) });
export const pendingLink = linkRequest.extend({ name: z.string(), email: z.string(), assigned: z.boolean() });

export function dmsAccountId(origin: string, id: string) {
  return origin + "/identityprovider/scim/" + encodeURIComponent(id);
}

export async function linkDmsAccount(
  db: AppDatabase,
  actorId: string,
  request: z.infer<typeof linkRequest>,
  previousUserId: string | null,
  action: "dms.link.auto" | "dms.link.confirm" | "dms.link.admin",
) {
  const { origin, id, userId } = request;
  if (!dmsOrigin || dmsOrigin !== origin || previousUserId === userId) return false;
  const accountId = dmsAccountId(origin, id);
  return db.transaction(async (tx) => {
    const [profile] = await tx.select().from(dmsIdentity).where(eq(dmsIdentity.id, accountId)).for("update");
    if (!profile) return false;
    const { issuer } = await oidcProvider(tx);
    const links = await tx
      .select({ identity: account.accountId, idToken: account.idToken })
      .from(account)
      .innerJoin(member, eq(member.userId, account.userId))
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(
        and(
          eq(organization.slug, defaultOrganization.slug),
          eq(account.userId, userId),
          eq(account.providerId, "oidc"),
        ),
      );
    const oidc = links.find((l) => currentOidcIdentity(l.identity, issuer));
    if (!oidc) return false;
    if (action === "dms.link.auto") {
      if (!oidc.idToken) return false;
      // INVARIANT: Better Auth verified this stored ID token before accepting the OIDC account.
      const { payload } = decode(oidc.idToken);
      if (
        payload.iss !== issuer ||
        typeof payload.sub !== "string" ||
        oidcIdentity(payload.iss, payload.sub) !== oidc.identity ||
        payload.email_verified !== true ||
        typeof payload.email !== "string" ||
        payload.email.toLowerCase() !== profile.email.toLowerCase()
      )
        return false;
    }
    const [changed] =
      previousUserId === null
        ? await tx
            .insert(account)
            .values({ id: accountId, accountId: id, providerId: "dvelop", userId })
            .onConflictDoNothing()
            .returning({ id: account.id })
        : await tx
            .update(account)
            .set({ userId })
            .where(
              and(
                eq(account.id, accountId),
                eq(account.providerId, "dvelop"),
                eq(account.accountId, id),
                eq(account.userId, previousUserId),
              ),
            )
            .returning({ id: account.id });
    if (!changed) return false;
    await writeAudit(tx, {
      actorId,
      action,
      channel: "browser",
      outcome: "succeeded",
      objectId: JSON.stringify({ ...request, previousUserId }),
    });
    return true;
  });
}
