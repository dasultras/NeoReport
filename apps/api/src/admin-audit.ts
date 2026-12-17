import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { accessDecision } from "@neoreport/shared/access";
import type { AccessGroups } from "./template-access";
import type { AppDatabase } from "@neoreport/shared/db";
import { auditActions, auditChannels, auditEvent, auditOutcomes } from "@neoreport/shared/db/schema";
import { and, count, desc, eq, gte, ilike, lt, or, sql } from "drizzle-orm";
import { type AppEnv, requireAction } from "./rbac";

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

const actionSchema = z.enum(auditActions);
const channelSchema = z.enum(auditChannels);
const pageLimit = 100;
const filtersSchema = z.object({
  since: z.iso.datetime({ offset: true }).optional(),
  q: z
    .string()
    .trim()
    .max(200)
    .refine((value) => !value.includes("\0"))
    .optional(),
  action: actionSchema.optional(),
  channel: channelSchema.optional(),
});

const entrySchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  actorId: z.string().nullable(),
  action: actionSchema,
  channel: channelSchema,
  outcome: z.enum(auditOutcomes),
  objectId: z.string().nullable(),
  decision: accessDecision.nullable(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/audit",
  middleware: [requireAction("audit")] as const,
  request: {
    query: filtersSchema.extend({
      offset: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(pageLimit).default(10),
    }),
  },
  responses: {
    200: {
      description: "Audit events matching the filters, newest first",
      content: { "application/json": { schema: z.object({ entries: z.array(entrySchema), total: z.number().int() }) } },
    },
    400: { description: "Invalid filter or pagination" },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
  },
});

const exportRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/audit.csv",
  middleware: [requireAction("audit")] as const,
  request: { query: filtersSchema },
  responses: {
    200: {
      description: "CSV export of all audit events matching the filters",
      content: { "text/csv": { schema: z.string() } },
    },
    400: { description: "Invalid filter" },
    401: { description: "No session" },
    403: { description: "Administrator role required" },
  },
});

const newestFirst = [desc(auditEvent.createdAt), desc(auditEvent.id)];
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

function auditFilter({ since, q, action, channel }: z.infer<typeof filtersSchema>) {
  const search = q && `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  return and(
    since ? gte(auditEvent.createdAt, new Date(since)) : undefined,
    action ? eq(auditEvent.action, action) : undefined,
    channel ? eq(auditEvent.channel, channel) : undefined,
    search
      ? or(
          ilike(auditEvent.actorId, search),
          ilike(auditEvent.action, search),
          ilike(auditEvent.channel, search),
          ilike(auditEvent.outcome, search),
          ilike(auditEvent.objectId, search),
          ilike(sql`${auditEvent.decision}::text`, search),
        )
      : undefined,
  );
}

function csvLine(fields: string[]): string {
  const cells = fields.map((value) => {
    const trimmed = value.trimStart();
    const prefix = trimmed !== value || /^[=+@＝＋－＠-]/u.test(trimmed) ? "'" : "";
    return `"${prefix}${value.replaceAll('"', '""')}"`;
  });
  return `${cells.join(";")}\r\n`;
}

export function adminAuditRoutes(database: AppDatabase) {
  return new OpenAPIHono<AppEnv>()
    .openapi(listRoute, async (c) => {
      const { offset, limit, ...filters } = c.req.valid("query");
      const where = auditFilter(filters);
      const result = await database.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(auditEvent)
          .where(where)
          .orderBy(...newestFirst)
          .limit(limit)
          .offset(offset);
        const [summary] = await tx.select({ total: count() }).from(auditEvent).where(where);
        return {
          entries: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
          total: summary!.total,
        };
      }, snapshot);
      c.header("Cache-Control", "private, no-store");
      return c.json(result, 200);
    })
    .openapi(exportRoute, (c) => {
      const where = auditFilter(c.req.valid("query"));
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const encoder = new TextEncoder();
      const exported = database.transaction(async (tx) => {
        let cursor: Pick<typeof auditEvent.$inferSelect, "createdAt" | "id"> | undefined;
        const source = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                csvLine([
                  "Zeitpunkt",
                  "Akteur-ID",
                  "Aktion",
                  "Zugang",
                  "Ergebnis",
                  "Objekt-ID",
                  "Ereignis-ID",
                  "Berechtigungsentscheidung",
                ]),
              ),
            );
          },
          async pull(controller) {
            const before =
              cursor &&
              sql`(${auditEvent.createdAt}, ${auditEvent.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`;
            const rows = await tx
              .select()
              .from(auditEvent)
              .where(and(where, before))
              .orderBy(...newestFirst)
              .limit(pageLimit);
            if (rows.length > 0) {
              const csv = rows
                .map((row) =>
                  csvLine([
                    row.createdAt.toISOString(),
                    row.actorId ?? "",
                    row.action,
                    row.channel,
                    row.outcome,
                    row.objectId ?? "",
                    row.id,
                    row.decision ? JSON.stringify(row.decision) : "",
                  ]),
                )
                .join("");
              controller.enqueue(encoder.encode(csv));
              cursor = rows.at(-1);
            }
            if (rows.length < pageLimit) controller.close();
          },
        });
        await source.pipeTo(writable, { preventClose: true });
      }, snapshot);
      void exported
        .then(
          () => writable.close(),
          (error: unknown) => writable.abort(error),
        )
        .catch(() => undefined);

      return c.body(readable, 200, {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="neoreport-protokoll.csv"',
      });
    });
}
