import type { AppDatabase } from "@neoreport/shared/db";
import { auditActions, auditChannels, auditEvent, auditOutcomes } from "@neoreport/shared/db/schema";
import { lt, sql } from "drizzle-orm";
import type { AccessGroups } from "./template-access";

export type AuditAction = (typeof auditActions)[number];
export type AuditChannel = (typeof auditChannels)[number];

export async function pruneAudit(database: AppDatabase, retentionDays: number): Promise<void> {
  if (retentionDays === 0) return;
  await database
    .delete(auditEvent)
    .where(lt(auditEvent.createdAt, sql`now() - make_interval(days => ${retentionDays})`));
}

export async function writeAudit(
  database: Pick<AppDatabase, "insert">,
  {
    actorId,
    action,
    channel,
    outcome,
    objectId,
  }: {
    actorId: string | null;
    action: AuditAction;
    channel: AuditChannel;
    outcome: (typeof auditOutcomes)[number];
    objectId?: string | null;
  },
): Promise<void> {
  await database.insert(auditEvent).values({ actorId, action, channel, outcome, objectId });
}

export async function auditAccess(
  db: Pick<AppDatabase, "insert">,
  groups: AccessGroups,
  actorId: string,
  channel: AuditChannel,
) {
  const rows = [...groups.decisions.values()].map(
    (decision) =>
      ({
        actorId,
        channel,
        action: "template.access",
        outcome: decision.reason === "granted" ? "succeeded" : "failed",
        objectId: [decision.repository, decision.folder ?? decision.rule].filter(Boolean).join("/"),
        decision,
      }) as const,
  );
  const inserts = [];
  const pageSize = 1000;
  for (let i = 0; i < rows.length; i += pageSize)
    inserts.push(db.insert(auditEvent).values(rows.slice(i, i + pageSize)));
  await Promise.all(inserts);
}
