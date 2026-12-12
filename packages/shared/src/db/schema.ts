import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

export const renderTarget = pgEnum("render_target", ["download", "create", "version"]);
export const renderStatus = pgEnum("render_status", ["pending", "succeeded", "failed", "cancelled"]);

// INVARIANT: id is also the DMS duplicate tag (d.velop uniqueTag) and the import-callback job id
export const render = pgTable(
  "render",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    apiKeyId: text("api_key_id"),
    batchId: uuid("batch_id"),
    templateId: text("template_id").notNull(),
    // WHY: the customer repo pins every included repo by tag, so its commit identifies all sources
    commitSha: text("commit_sha").notNull(),
    fileName: text("file_name").notNull(),
    target: renderTarget("target").notNull(),
    status: renderStatus("status").default("pending").notNull(),
    error: text("error"),
    dms: text("dms"),
    bindingId: text("binding_id"),
    dmsRepositoryId: text("dms_repository_id"),
    dmsParentId: text("dms_parent_id"),
    dmsObjectId: text("dms_object_id"),
    dmsVersionId: text("dms_version_id"),
    dmsOperationHash: text("dms_operation_hash"),
    dmsWarnings: jsonb("dms_warnings").$type<{ code: string; message: string; property?: string; label?: string }[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("render_user_id_created_at_idx").on(table.userId, table.createdAt),
    index("render_batch_id_idx").on(table.batchId),
  ],
);

export const auditActions = [
  "login",
  "render",
  "dms.store",
  "dms.version",
  "batch.create",
  "batch.retry",
  "batch.cancel",
  "repo.sync",
  "api-key.create",
  "api-key.revoke",
  "mcp.authorize",
  "mcp.revoke",
  "mcp.branch",
  "develop.extensions",
] as const;
export const auditChannels = ["browser", "develop", "api", "mcp", "webhook", "system"] as const;
export const auditOutcomes = ["succeeded", "failed"] as const;

export const auditEvent = pgTable(
  "audit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).defaultNow().notNull(),
    actorId: text("actor_id"),
    action: text("action", { enum: auditActions }).notNull(),
    channel: text("channel", { enum: auditChannels }).notNull(),
    outcome: text("outcome", { enum: auditOutcomes }).notNull(),
    objectId: text("object_id"),
  },
  (table) => [index("audit_event_created_at_id_idx").on(table.createdAt, table.id)],
);

export const apikey = pgTable(
  "apikey",
  {
    id: text("id").primaryKey(),
    configId: text("config_id").default("default").notNull(),
    name: text("name"),
    start: text("start"),
    referenceId: text("reference_id").notNull(),
    prefix: text("prefix"),
    key: text("key").notNull(),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at"),
    enabled: boolean("enabled").default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").default(true),
    rateLimitTimeWindow: integer("rate_limit_time_window"),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count").default(0),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    permissions: text("permissions"),
    metadata: text("metadata"),
  },
  (table) => [
    index("apikey_config_id_idx").on(table.configId),
    index("apikey_reference_id_idx").on(table.referenceId),
    index("apikey_key_idx").on(table.key),
  ],
);

export const dvelopExtension = pgTable(
  "dvelop_extension",
  {
    origin: text("origin").notNull(),
    id: text("id").notNull(),
    location: text("location").notNull(),
  },
  (table) => [primaryKey({ columns: [table.origin, table.id] })],
);

export const mcpRevocation = pgTable(
  "mcp_revocation",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId] })],
);
