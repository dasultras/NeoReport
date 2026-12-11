import { index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

export const renderTarget = pgEnum("render_target", ["download", "create", "version"]);
export const renderStatus = pgEnum("render_status", ["pending", "succeeded", "failed"]);

// INVARIANT: id is also the DMS duplicate tag (d.velop uniqueTag) and the import-callback job id
export const render = pgTable(
  "render",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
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

export const dvelopExtension = pgTable(
  "dvelop_extension",
  {
    origin: text("origin").notNull(),
    id: text("id").notNull(),
    location: text("location").notNull(),
  },
  (table) => [primaryKey({ columns: [table.origin, table.id] })],
);
