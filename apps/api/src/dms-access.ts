import type { AppDatabase } from "@neoreport/shared/db";
import { dmsGroupMapping, dmsLogin, localGroup } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { eq } from "drizzle-orm";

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
