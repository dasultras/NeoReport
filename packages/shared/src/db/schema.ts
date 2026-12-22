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
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AccessDecision, Grants } from "../access";
import { user, organization } from "./auth-schema";

export * from "./auth-schema";

export const organizationRole = pgTable(
  "organization_role",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    permission: text("permission").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at"),
  },
  (table) => [uniqueIndex("organization_role_key").on(table.organizationId, table.role)],
);

export const localGroup = pgTable("local_group", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
});

export const groupMember = pgTable(
  "group_member",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => localGroup.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] }), index("group_member_user_idx").on(table.userId)],
);

export const dmsIdentity = pgTable("dms_identity", {
  id: text("id").primaryKey(),
  origin: text("origin").notNull(),
  subject: text("subject").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  localUserId: text("local_user_id")
    .unique()
    .references(() => user.id, { onDelete: "set null" }),
});

export const dmsLogin = pgTable("dms_login", {
  origin: text("origin").primaryKey(),
  requireOidc: boolean("require_oidc").notNull(),
});

export const dmsGroupMapping = pgTable(
  "dms_group_mapping",
  {
    origin: text("origin").notNull(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => localGroup.id, { onDelete: "cascade" }),
    groups: jsonb("groups").$type<"all" | string[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.origin, table.groupId] })],
);

export const groupProof = pgTable("group_proof", {
  identity: text("identity").primaryKey(),
  issuer: text("issuer").notNull(),
  groups: text("groups").array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const groupMapping = pgTable(
  "group_mapping",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => localGroup.id, { onDelete: "cascade" }),
    issuer: text("issuer").notNull(),
    externalGroup: text("external_group").notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.issuer, table.externalGroup] })],
);

export const templateRepository = pgTable("template_repository", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  branch: text("branch").notNull(),
});

export const accessReview = pgTable("access_review", {
  repository: text("repository").primaryKey(),
  sourceHash: text("source_hash").notNull(),
  base: text("base").notNull(),
  sha: text("sha").notNull(),
  authorId: text("author_id").notNull(),
  changes: jsonb("changes").$type<{ path: string; grants: Grants | null }[]>().notNull(),
});

export const templateReview = pgTable(
  "template_review",
  {
    repository: text("repository").notNull(),
    sourceHash: text("source_hash").notNull(),
    base: text("base").notNull(),
    sha: text("sha").notNull(),
    authorId: text("author_id").notNull(),
    branch: text("branch").notNull(),
    paths: jsonb("paths").$type<string[]>().notNull(),
    templates: jsonb("templates").$type<{ id: string; path: string; title: string; deleted?: true }[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.repository, table.sha] })],
);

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
    templateRepoId: text("template_repo_id").notNull(),
    templateId: text("template_id").notNull(),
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
  "oidc.stage",
  "oidc.switch",
  "oidc.link",
  "oidc.cancel",
  "oidc.recovery.issue",
  "oidc.recovery.redeem",
  "template.submit",
  "template.publish",
  "template.discard",
  "template.preview",
  "template.access",
  "role.save",
  "role.assign",
  "role.remove",
  "login",
  "render",
  "dms.store",
  "dms.version",
  "batch.create",
  "batch.retry",
  "batch.cancel",
  "repo.sync",
  "access.submit",
  "access.publish",
  "access.discard",
  "group.create",
  "group.rename",
  "group.member.add",
  "group.member.remove",
  "group.mapping.add",
  "group.mapping.remove",
  "group.dms",
  "dms.login",
  "dms.link.auto",
  "dms.link.confirm",
  "dms.link.admin",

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
    decision: jsonb("decision").$type<AccessDecision>(),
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

export const oidcSettings = pgTable("oidc_settings", {
  id: text("id", { enum: ["active", "pending", "environment"] }).primaryKey(),
  revision: uuid("revision").defaultRandom().notNull(),
  issuer: text("issuer").notNull(),
  clientId: text("client_id").notNull(),
  discoveryUrl: text("discovery_url").notNull(),
  encryptedSecret: text("encrypted_secret"),
});

export const oidcChallenge = pgTable("oidc_challenge", {
  digest: text("digest").primaryKey(),
  purpose: text("purpose", { enum: ["recovery", "redeem", "link"] }).notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  sessionId: text("session_id"),
  revision: uuid("revision"),
  identity: text("identity").unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
