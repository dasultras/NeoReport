import {
  type Binding,
  type DvelopAdapter,
  type DvelopCategory,
  type DvelopStoreResult,
  type DvelopVersion,
  DvelopWriteUncertainError,
  findCategory,
  findProperty,
  isFolder,
  matchesCreate,
  matchesEdit,
  writeProperties,
} from "@neoreport/adapter-dvelop";
import { render as renders } from "@neoreport/shared/db/schema";
import {
  DmsConflictError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  extractDmsProperties,
  schemaMappings,
} from "@neoreport/shared/dms";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { defaultFormStateBehavior, isRecord, migratePayload } from "@neoreport/shared/migrate";
import { createSchemaUtils } from "@rjsf/utils";
import { and, eq, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { database } from "./db";
import { errorMessage } from "./errors";
import type { AppEnv } from "./rbac";
import { type Template, type TemplateRepo, render, validatePayload } from "./templates";

type Field = { name: string; path: string; propertyId: string; label: string; internal: boolean };

export function fieldsOf(template: Template, target: DvelopCategory, binding: Binding): Field[] {
  return schemaMappings(template.schema).flatMap(({ path, write, internal }) => {
    const property = write === undefined ? undefined : findProperty(target, write, binding);
    return write && property
      ? [{ name: write, path: path.join("."), propertyId: property.id, label: property.displayName, internal }]
      : [];
  });
}

export function fieldErrors(error: DmsValidationError, fields: Field[], target: DvelopCategory) {
  return error.fields.map(({ property, message }) => {
    const field = fields.find(({ propertyId }) => propertyId === property);
    const label = target.propertyFields.find(({ id }) => id === property)?.displayName ?? property;
    return { label, property: field && `.${field.path}`, message };
  });
}

function changedProperties(values: Record<string, string[]>, base: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(values).filter(([id, next]) => {
      const previous = base[id] ?? [];
      return previous.length !== next.length || next.some((value, index) => previous[index] !== value);
    }),
  );
}

export async function versionEnvelope(adapter: DvelopAdapter, headers: Headers, version: DvelopVersion | undefined) {
  if (!version?.mainblobHref) return undefined;
  const envelope = await extractEnvelope(await adapter.download(headers, version.mainblobHref)).catch(() => undefined);
  const manifest = envelope?.manifest;
  if (
    !isRecord(envelope?.payload) ||
    !isRecord(envelope.schema) ||
    !isRecord(manifest) ||
    typeof manifest.templateRepoId !== "string" ||
    typeof manifest.templateId !== "string"
  ) {
    return undefined;
  }
  return {
    payload: envelope.payload,
    schema: envelope.schema,
    manifest,
    templateRepoId: manifest.templateRepoId,
    templateId: manifest.templateId,
  };
}

export function versionPayload(repo: TemplateRepo, template: Template, payload: unknown): Record<string, unknown> {
  const schemaUtils = createSchemaUtils(repo.validator, template.schema, defaultFormStateBehavior);
  const migrated = migratePayload(schemaUtils, template.schema, payload).payload;
  const filled = schemaUtils.getDefaultFormState(template.schema, migrated);
  return isRecord(filled) ? filled : {};
}

export function failure(c: Context<AppEnv>, error: unknown) {
  if (error instanceof DmsSessionExpiredError) {
    return c.json({ error: "d.velop session expired", loginUrl: error.loginUrl }, 401);
  }
  if (error instanceof DmsNotFoundError) return c.json({ error: errorMessage(error) }, 404);
  return c.json({ error: errorMessage(error) }, 502);
}

type DocumentTarget = { adapter: DvelopAdapter; repo: TemplateRepo; template: Template; binding: Binding };
type DocumentRequest = {
  repoId: string;
  contextDocId: string;
  bindingId: string;
  mode: "new" | "version";
  payload: Record<string, unknown>;
  renderId: string;
  fileName?: string;
  expectedVersion?: string;
  alterationText?: string;
  internalChanges?: string[];
};

function hashOperation(operation: Record<string, unknown>): string {
  const canonical = JSON.stringify(operation, (_key, value: unknown) =>
    isRecord(value)
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
  return new Bun.CryptoHasher("sha256").update(canonical).digest("hex");
}

async function planWrite(
  c: Context<AppEnv>,
  { adapter, repo, template, binding }: DocumentTarget,
  request: DocumentRequest,
) {
  const { repoId, contextDocId, mode, payload, renderId, expectedVersion, internalChanges } = request;
  const headers = c.get("dvelopHeaders");
  const [object, categories] = await Promise.all([
    adapter.getObject(headers, repoId, contextDocId),
    adapter.objectDefinitions(headers, repoId),
  ]);
  const target = findCategory(categories, binding.targetCategory);
  if (!target || (mode === "new" && !matchesCreate(binding, object, categories))) {
    return c.json({ error: "The binding does not match the DMS object", details: [] }, 422);
  }
  const parentId = mode === "new" && isFolder(object, categories) ? object.id : undefined;
  const { values, unmapped } = writeProperties(extractDmsProperties(template.schema, payload), target, binding);
  const explicitFailures = schemaMappings(template.schema).flatMap(({ path, write }) =>
    write && Object.hasOwn(binding.properties, write) && unmapped.includes(write)
      ? [
          {
            property: `.${path.join(".")}`,
            message: `Die DMS-Zuordnung für „${write}“ konnte nicht aufgelöst werden.`,
          },
        ]
      : [],
  );
  if (explicitFailures.length > 0) {
    return c.json({ error: "The DMS binding could not be resolved", details: explicitFailures }, 422);
  }
  let properties = values;
  if (mode === "version") {
    const [current] = await adapter.versions(headers, repoId, object.id);
    if (current?.id !== expectedVersion) {
      return c.json({ error: "The DMS revision changed", renderId, reason: "revision-conflict" }, 409);
    }
    const envelope = await versionEnvelope(adapter, headers, current);
    if (
      !envelope ||
      envelope.templateRepoId !== repo.source.id ||
      !matchesEdit(binding, envelope.templateId, object, categories)
    ) {
      return c.json({ error: "The DMS revision has no matching NeoReport envelope", details: [] }, 422);
    }
    const baseline = versionPayload(repo, template, envelope.payload);
    const previous = writeProperties(extractDmsProperties(template.schema, baseline), target, binding).values;
    const delta = changedProperties(values, previous);
    const mappedFields = fieldsOf(template, target, binding);
    const removed = mappedFields.flatMap(({ path, propertyId, internal }) =>
      !values[propertyId]?.length && (internal ? internalChanges?.includes(path) : previous[propertyId]?.length)
        ? [{ property: `.${path}`, message: "Leere diesen Indexwert direkt in d.velop." }]
        : [],
    );
    if (removed.length > 0) return c.json({ error: "Clear index values in d.velop", details: removed }, 422);
    const internalFields = mappedFields.filter(({ internal }) => internal);
    const internalIds = new Set(internalFields.map(({ propertyId }) => propertyId));
    const changedIds = new Set(
      internalFields.filter(({ path }) => internalChanges?.includes(path)).map(({ propertyId }) => propertyId),
    );
    properties = Object.fromEntries(
      Object.entries(values).filter(([id]) => (internalIds.has(id) ? changedIds.has(id) : Object.hasOwn(delta, id))),
    );
  }
  try {
    await adapter.validate(
      headers,
      repoId,
      mode === "new"
        ? { category: target, properties, parentId }
        : { category: target, properties, objectId: object.id },
    );
  } catch (error) {
    if (!(error instanceof DmsValidationError)) throw error;
    return c.json(
      {
        error: "DMS validation failed",
        details: fieldErrors(error, fieldsOf(template, target, binding), target).map(({ label, property, message }) =>
          property ? { property, message } : { message: `${label}: ${message}` },
        ),
      },
      422,
    );
  }
  return { object, target, properties, parentId };
}

export async function writeDocument(c: Context<AppEnv>, document: DocumentTarget, request: DocumentRequest) {
  const { adapter, repo, template, binding } = document;
  const { repoId, contextDocId, bindingId, mode, payload, renderId, expectedVersion, alterationText, internalChanges } =
    request;
  const details = validatePayload(template, payload, repo.validator);
  if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);
  if (mode === "version" && !expectedVersion) {
    return c.json({ error: "A new version needs expectedVersion", details: [] }, 422);
  }
  const headers = c.get("dvelopHeaders");
  const userId = c.get("user").id;
  const fileName = request.fileName ?? `${template.id}.pdf`;
  const operationHash = hashOperation({
    templateRepoId: repo.source.id,
    templateId: template.id,
    repoId,
    contextDocId,
    bindingId,
    mode,
    fileName,
    expectedVersion,
    alterationText,
    internalChanges,
    payload,
  });
  const pending = (id: string) =>
    c.json(
      { error: "Check the operation in d.velop before writing again", renderId: id, reason: "dms-review-required" },
      409,
    );
  const changed = () => c.json({ error: "Operation parameters changed", renderId, reason: "request-changed" }, 409);
  const findAttempts = (db: Pick<typeof database, "select">) =>
    db
      .select()
      .from(renders)
      .where(
        and(
          eq(renders.userId, userId),
          eq(renders.dms, "dvelop"),
          or(eq(renders.id, renderId), and(eq(renders.dmsOperationHash, operationHash), eq(renders.status, "pending"))),
        ),
      );
  const operationResult = (attempts: (typeof renders.$inferSelect)[]) => {
    const previous = attempts.find(({ id }) => id === renderId);
    if (
      previous &&
      (previous.dmsOperationHash !== operationHash ||
        (previous.status === "failed" && previous.commitSha !== repo.commitSha))
    ) {
      return changed();
    }
    if (previous?.status === "succeeded" && previous.dmsObjectId) {
      return c.json(
        {
          renderId: previous.id,
          objectId: previous.dmsObjectId,
          versionId: previous.dmsVersionId ?? undefined,
          href: adapter.detailsHref(repoId, previous.dmsObjectId),
          warnings: previous.dmsWarnings ?? undefined,
          ...(previous.dmsParentId ? { linked: previous.error === null, linkError: previous.error ?? undefined } : {}),
        },
        200,
      );
    }
    const locked = attempts.find(({ status }) => status === "pending");
    return locked ? pending(locked.id) : undefined;
  };
  const existing = operationResult(await findAttempts(database));
  if (existing) return existing;

  const plan = await planWrite(c, document, request).catch((error: unknown) => failure(c, error));
  if (plan instanceof Response) return plan;
  const { object, target, properties, parentId } = plan;

  const row = await database.transaction(async (tx) => {
    // WHY: two tabs can submit the same pending operation with different request IDs
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${operationHash}`}, 0))`);
    const attempts = await findAttempts(tx);
    const previous = operationResult(attempts);
    if (previous) return previous;
    const [claimed] = attempts.length
      ? await tx.update(renders).set({ status: "pending", error: null }).where(eq(renders.id, renderId)).returning()
      : await tx
          .insert(renders)
          .values({
            id: renderId,
            userId,
            templateRepoId: repo.source.id,
            templateId: template.id,
            commitSha: repo.commitSha,
            fileName,
            target: mode === "new" ? "create" : "version",
            dms: "dvelop",
            bindingId,
            dmsRepositoryId: repoId,
            dmsParentId: parentId,
            dmsObjectId: mode === "version" ? object.id : undefined,
            dmsOperationHash: operationHash,
          })
          .onConflictDoNothing({ target: renders.id })
          .returning();
    return claimed ?? changed();
  });
  if (row instanceof Response) return row;
  const finish = (values: Partial<typeof renders.$inferInsert>) =>
    database.update(renders).set(values).where(eq(renders.id, row.id));
  const incompleteLink = parentId ? "Die Aktenverknüpfung wurde noch nicht bestätigt." : null;
  const followUpWarnings = [{ code: "dms-follow-up", message: "Die DMS-Rückmeldung zur Ablage ist unvollständig." }];
  const fields = fieldsOf(template, target, binding);
  const warningsFor = (result: DvelopStoreResult) =>
    result.warnings?.map((warning) => {
      const field = fields.find(({ propertyId }) => propertyId === warning.property);
      return field ? { ...warning, property: `.${field.path}`, label: field.label } : warning;
    }) ?? [];
  let committed: DvelopStoreResult | undefined;
  const onReceipt = async (result: DvelopStoreResult) => {
    committed = result;
    await finish({
      status: "succeeded",
      dmsObjectId: result.objectId,
      error: incompleteLink,
      dmsWarnings: [...warningsFor(result), ...followUpWarnings],
    });
  };

  try {
    const pdf = await render(repo, template, payload);
    const stored =
      mode === "new"
        ? await adapter.create(headers, repoId, {
            renderId: row.id,
            fileName,
            pdf,
            categoryId: target.id,
            properties,
            parentId,
            onReceipt,
          })
        : await adapter.update(headers, repoId, object.id, {
            fileName,
            pdf,
            properties,
            expectedVersion: expectedVersion!,
            alterationText,
            onReceipt,
          });
    const warnings = stored.warnings && warningsFor(stored);
    await finish({
      status: "succeeded",
      error: stored.linked === false ? (stored.linkError ?? "Folder link failed") : null,
      dmsObjectId: stored.objectId,
      dmsVersionId: stored.versionId,
      dmsWarnings: warnings ?? null,
    });
    return c.json({ renderId: row.id, ...stored, warnings }, 201);
  } catch (error) {
    if (committed) {
      await onReceipt(committed);
      return c.json(
        {
          renderId: row.id,
          ...committed,
          warnings: [...warningsFor(committed), ...followUpWarnings],
          ...(incompleteLink ? { linked: false, linkError: incompleteLink } : {}),
        },
        201,
      );
    }
    if (error instanceof DvelopWriteUncertainError) {
      await finish({ error: error.message });
      return pending(row.id);
    }
    await finish({ status: "failed", error: errorMessage(error) });
    if (error instanceof DmsConflictError) {
      return c.json({ error: error.message, renderId: row.id, reason: "revision-conflict" }, 409);
    }
    if (error instanceof DmsSessionExpiredError || error instanceof DmsNotFoundError) return failure(c, error);
    return c.json({ error: errorMessage(error), renderId: row.id }, 502);
  }
}
