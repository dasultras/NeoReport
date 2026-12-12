import { join } from "node:path";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import {
  type Binding,
  type DvelopAdapter,
  type DvelopCategory,
  type DvelopObject,
  type DvelopStoreResult,
  type DvelopVersion,
  DvelopWriteUncertainError,
  bindingsSchema,
  contextProperties,
  createDvelopAdapter,
  findCategory,
  findProperty,
  isFolder,
  matchesCreate,
  matchesEdit,
  writeProperties,
} from "@neoreport/adapter-dvelop";
import { account, dvelopExtension, render as renders, user as users } from "@neoreport/shared/db/schema";
import {
  DmsConflictError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  extractDmsProperties,
  prefillFromDms,
  schemaMappings,
} from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { defaultFormStateBehavior, isRecord, migratePayload } from "@neoreport/shared/migrate";
import { createSchemaUtils } from "@rjsf/utils";
import { and, eq, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { database } from "./db";
import { type AppEnv, groupRole, provisionMembership, requireAdmin, requireWriter } from "./rbac";
import { type Template, type TemplateRepo, render, templateRepo, validatePayload } from "./templates";

const env = parseEnv(process.env);
const dvelop =
  env.DMS_ADAPTER === "dvelop"
    ? {
        adapter: createDvelopAdapter({ baseUrl: env.DVELOP_BASE_URL, appPath: env.DVELOP_APP_PATH }),
        appPath: env.DVELOP_APP_PATH,
        origin: new URL(env.DVELOP_BASE_URL).origin,
        groups: { admin: env.DVELOP_ADMIN_GROUPS, user: env.DVELOP_USER_GROUPS, reader: env.DVELOP_READER_GROUPS },
      }
    : undefined;
const clientPath = "/api/v1/dms/dvelop/client";

function configured() {
  if (!dvelop) {
    throw new HTTPException(404, { res: Response.json({ error: "d.velop is not configured" }, { status: 404 }) });
  }
  return dvelop;
}

function clientRedirect(c: Context): string {
  return `${configured().appPath}${clientPath}${new URL(c.req.url).search}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function dvelopUser(c: Context<AppEnv>, platformUserId?: string) {
  if (!dvelop) return undefined;
  const path = c.req.path;
  const dvelopRoute = path.startsWith("/api/v1/dms/dvelop/") || path.startsWith("/api/v1/admin/dvelop/");
  const headers = new Headers(c.req.raw.headers);
  if (!dvelopRoute && (platformUserId || !dvelop.adapter.hasSession(headers))) return undefined;
  const isClient = path === clientPath;
  let identity;
  try {
    identity = await dvelop.adapter.validateSession(headers, isClient ? clientRedirect(c) : undefined);
  } catch (error) {
    if (!(error instanceof DmsSessionExpiredError)) throw error;
    return isClient
      ? c.redirect(error.loginUrl, 302)
      : c.json({ error: "d.velop session expired", loginUrl: error.loginUrl }, 401);
  }
  const groupsConfigured = Object.values(dvelop.groups).some((groups) => groups.length > 0);
  const role = groupsConfigured ? groupRole(identity.groups, dvelop.groups) : "member";
  if (!role) return c.json({ error: "Forbidden" }, 403);
  const link = {
    id: `${dvelop.origin}/identityprovider/scim/${encodeURIComponent(identity.id)}`,
    accountId: identity.id,
    providerId: "dvelop",
  };
  const findLinkedUser = () =>
    database
      .select({ user: users })
      .from(account)
      .innerJoin(users, eq(users.id, account.userId))
      .where(
        and(eq(account.id, link.id), eq(account.accountId, link.accountId), eq(account.providerId, link.providerId)),
      );
  let [linked] = await findLinkedUser();
  if (!linked && !platformUserId) {
    await database.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ id: crypto.randomUUID(), name: identity.name, email: identity.email.toLowerCase() })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (!created) return;
      const [claimed] = await tx
        .insert(account)
        .values({ ...link, userId: created.id })
        .onConflictDoNothing({ target: account.id })
        .returning({ id: account.id });
      if (!claimed) {
        await tx.delete(users).where(eq(users.id, created.id));
        return;
      }
      await provisionMembership(tx, created.id);
    });
    [linked] = await findLinkedUser();
  }
  if (!linked || (platformUserId && linked.user.id !== platformUserId)) return c.json({ error: "Forbidden" }, 403);
  return { user: linked.user, role, headers };
}

const bindingCache = new WeakMap<TemplateRepo, Promise<Binding[]>>();

async function readBindings(repo: TemplateRepo): Promise<Binding[]> {
  const files = [...repo.files].filter(
    (path) => path === "dms-bindings.json" || /^templates\/[^/]+\/dms-bindings\.json$/.test(path),
  );
  const lists = await Promise.all(
    files.map(async (path) => {
      const folder = path === "dms-bindings.json" ? undefined : path.split("/")[1];
      return bindingsSchema.parse(await Bun.file(join(repo.dir, path)).json()).map((binding) => {
        const templateId = folder ?? binding.templateId;
        if (!templateId || (folder && binding.templateId && binding.templateId !== folder)) {
          throw new Error(`${path}: binding ${binding.bindingId} needs the templateId of its folder`);
        }
        return { ...binding, templateId };
      });
    }),
  );
  const all = lists.flat();
  const duplicate = all.find(
    ({ bindingId }, index) => all.findIndex((other) => other.bindingId === bindingId) !== index,
  );
  if (duplicate) throw new Error(`Duplicate d.velop bindingId ${duplicate.bindingId}`);
  return all;
}

function bindings(repo = templateRepo()): Promise<Binding[]> {
  const cached = bindingCache.get(repo) ?? readBindings(repo);
  bindingCache.set(repo, cached);
  return cached;
}

type Field = { name: string; path: string; propertyId: string; label: string; internal: boolean };

function fieldsOf(template: Template, target: DvelopCategory, binding: Binding): Field[] {
  return schemaMappings(template.schema).flatMap(({ path, write, internal }) => {
    const property = write === undefined ? undefined : findProperty(target, write, binding);
    return write && property
      ? [{ name: write, path: path.join("."), propertyId: property.id, label: property.displayName, internal }]
      : [];
  });
}

function fieldErrors(error: DmsValidationError, fields: Field[], target: DvelopCategory) {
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

async function versionEnvelope(adapter: DvelopAdapter, headers: Headers, version: DvelopVersion | undefined) {
  if (!version?.mainblobHref) return undefined;
  const envelope = await extractEnvelope(await adapter.download(headers, version.mainblobHref)).catch(() => undefined);
  const manifest = envelope?.manifest;
  if (
    !isRecord(envelope?.payload) ||
    !isRecord(envelope.schema) ||
    !isRecord(manifest) ||
    typeof manifest.templateId !== "string"
  ) {
    return undefined;
  }
  return { payload: envelope.payload, schema: envelope.schema, manifest, templateId: manifest.templateId };
}

function versionPayload(repo: TemplateRepo, template: Template, payload: unknown): Record<string, unknown> {
  const schemaUtils = createSchemaUtils(repo.validator, template.schema, defaultFormStateBehavior);
  const migrated = migratePayload(schemaUtils, template.schema, payload).payload;
  const filled = schemaUtils.getDefaultFormState(template.schema, migrated);
  return isRecord(filled) ? filled : {};
}

function contextOf(repoId: string, object: DvelopObject, categories: DvelopCategory[]) {
  const category = findCategory(categories, object.category);
  return {
    repoId,
    objectId: object.id,
    isFolder: isFolder(object, categories),
    category: { id: object.category, name: category?.displayName ?? object.category },
    properties: (category?.propertyFields ?? []).flatMap(({ id, displayName }) => {
      const values = object.properties[id];
      return values?.length ? [{ label: displayName, value: values.join(", ") }] : [];
    }),
  };
}

function choicesOf(list: Binding[], categories: DvelopCategory[]) {
  const repo = templateRepo();
  return list.flatMap((binding) => {
    const template = repo.templates.get(binding.templateId);
    const target = findCategory(categories, binding.targetCategory);
    if (!template || !target) return [];
    return [
      {
        bindingId: binding.bindingId,
        templateId: template.id,
        title: binding.title ?? template.title,
        templateTitle: template.title,
        targetCategory: { id: target.id, name: target.displayName },
      },
    ];
  });
}

function failure(c: Context<AppEnv>, error: unknown) {
  if (error instanceof DmsSessionExpiredError) {
    return c.json({ error: "d.velop session expired", loginUrl: error.loginUrl }, 401);
  }
  if (error instanceof DmsNotFoundError) return c.json({ error: errorMessage(error) }, 404);
  return c.json({ error: errorMessage(error) }, 502);
}

const errorSchema = z.object({ error: z.string() });
const expiredSchema = errorSchema.extend({ loginUrl: z.string() });
const detailsSchema = errorSchema.extend({
  details: z.array(z.object({ property: z.string().optional(), message: z.string().optional() })),
});
const repoParams = z.object({ repoId: z.string() });
const objectParams = repoParams.extend({ docId: z.string() });
const categorySchema = z.object({ id: z.string(), name: z.string() });
const contextSchema = z.object({
  repoId: z.string(),
  objectId: z.string(),
  isFolder: z.boolean(),
  category: categorySchema,
  properties: z.array(z.object({ label: z.string(), value: z.string() })),
});
const choiceSchema = z.object({
  bindingId: z.string(),
  templateId: z.string(),
  title: z.string(),
  templateTitle: z.string(),
  targetCategory: categorySchema,
});
const missingSchema = z.object({ label: z.string(), property: z.string().optional(), message: z.string() });
const storedSchema = z.object({
  renderId: z.uuid(),
  objectId: z.string(),
  versionId: z.string().optional(),
  href: z.string().optional(),
  linked: z.boolean().optional(),
  linkError: z.string().optional(),
  warnings: z
    .array(
      z.object({
        code: z.string(),
        message: z.string(),
        property: z.string().optional(),
        label: z.string().optional(),
      }),
    )
    .optional(),
});
const storeConflict = errorSchema.extend({
  renderId: z.uuid(),
  reason: z.enum(["revision-conflict", "request-changed", "dms-review-required"]),
});
const common = {
  401: {
    description: "No session or d.velop session expired",
    content: { "application/json": { schema: expiredSchema } },
  },
  403: { description: "Role does not allow this", content: { "application/json": { schema: errorSchema } } },
  404: {
    description: "d.velop not configured, unknown binding or DMS object",
    content: { "application/json": { schema: errorSchema } },
  },
  502: { description: "DMS request failed", content: { "application/json": { schema: errorSchema } } },
};

const clientRoute = createRoute({
  method: "get",
  path: clientPath,
  request: {
    query: z.object({ repoId: z.string(), docId: z.string(), mode: z.enum(["create", "edit"]).default("create") }),
  },
  responses: {
    302: { description: "Context page of the web UI, or d.velop login with a redirect back here" },
    401: common[401],
    404: common[404],
  },
});

const templatesRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/dvelop/{repoId}/objects/{docId}/templates",
  request: { params: objectParams },
  responses: {
    200: {
      description: "Bindings that match the category and properties of the context object",
      content: {
        "application/json": { schema: z.object({ context: contextSchema, templates: z.array(choiceSchema) }) },
      },
    },
    ...common,
  },
});

const prefillRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/dvelop/{repoId}/objects/{docId}/prefill",
  request: { params: objectParams, query: z.object({ bindingId: z.string(), version: z.string().optional() }) },
  responses: {
    200: {
      description: "Payload mapped from the context object, missing DMS fields and the mapped DMS properties",
      content: {
        "application/json": {
          schema: z.object({
            context: contextSchema,
            binding: choiceSchema,
            payload: z.record(z.string(), z.unknown()),
            missing: z.array(missingSchema),
            fields: z.array(
              z.object({
                name: z.string(),
                path: z.string(),
                propertyId: z.string(),
                label: z.string(),
                internal: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    422: {
      description: "The selected revision has no matching NeoReport envelope",
      content: { "application/json": { schema: errorSchema } },
    },
    ...common,
  },
});

const envelopeRoute = createRoute({
  method: "get",
  path: "/api/v1/dms/dvelop/{repoId}/objects/{docId}/envelope",
  request: { params: objectParams },
  responses: {
    200: {
      description: "Envelope of the current main file with its base version and the matching edit bindings",
      content: {
        "application/json": {
          schema: z.object({
            context: contextSchema,
            templateId: z.string(),
            payload: z.record(z.string(), z.unknown()),
            schema: z.record(z.string(), z.unknown()),
            manifest: z.record(z.string(), z.unknown()),
            baseVersionId: z.string(),
            bindings: z.array(choiceSchema),
          }),
        },
      },
    },
    ...common,
    422: {
      description: "No PDF main file or no NeoReport envelope",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const validValuesRoute = createRoute({
  method: "post",
  path: "/api/v1/dms/dvelop/{repoId}/valid-values/{propertyRef}",
  request: {
    params: repoParams.extend({ propertyRef: z.string() }),
    body: { required: true, content: { "application/json": { schema: z.object({ bindingId: z.string() }) } } },
  },
  responses: {
    200: {
      description: "DMS value list of a mapped property in the target category; null without value list",
      content: { "application/json": { schema: z.object({ values: z.array(z.string()).nullable() }) } },
    },
    ...common,
  },
});

const documentsRoute = createRoute({
  method: "post",
  path: "/api/v1/dms/dvelop/{repoId}/documents",
  // WHY: Typst receives the payload as one CLI argument, which Linux caps at 128 KiB
  middleware: [bodyLimit({ maxSize: 100 * 1024 }), requireWriter] as const,
  request: {
    params: repoParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            contextDocId: z.string(),
            bindingId: z.string(),
            mode: z.enum(["new", "version"]),
            payload: z.record(z.string(), z.unknown()),
            fileName: z
              .string()
              .regex(/^[^/\\]+\.pdf$/)
              .optional(),
            expectedVersion: z.string().optional(),
            alterationText: z.string().max(255).optional(),
            internalChanges: z.array(z.string()).optional(),
            renderId: z.uuid().openapi({ description: "Stable operation ID generated before submission" }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Retried render was already stored",
      content: { "application/json": { schema: storedSchema } },
    },
    201: {
      description: "PDF/A-3b stored; linked false means the file is stored but the folder link failed",
      content: { "application/json": { schema: storedSchema } },
    },
    ...common,
    409: {
      description: "The base revision, operation parameters or outcome must be checked before writing",
      content: { "application/json": { schema: storeConflict } },
    },
    502: {
      description: "Rendering or DMS request failed; retry with renderId",
      content: { "application/json": { schema: errorSchema.extend({ renderId: z.uuid().optional() }) } },
    },
    413: { description: "Request body larger than 100 KiB" },
    422: {
      description: "Payload, binding or DMS validation failed",
      content: { "application/json": { schema: detailsSchema } },
    },
  },
});

const linkRoute = createRoute({
  method: "post",
  path: "/api/v1/dms/dvelop/{repoId}/objects/{docId}/link",
  middleware: [requireWriter] as const,
  request: {
    params: objectParams,
    body: { required: true, content: { "application/json": { schema: z.object({ renderId: z.uuid() }) } } },
  },
  responses: {
    200: {
      description: "Folder link of a stored render repaired without storing the file again",
      content: { "application/json": { schema: z.object({ linked: z.literal(true) }) } },
    },
    ...common,
  },
});

const installationRoute = createRoute({
  method: "get",
  path: "/api/v1/admin/dvelop/{repoId}/installation-test",
  middleware: [requireAdmin] as const,
  request: { params: repoParams },
  responses: {
    200: {
      description: "Repository, source, context actions and bindings resolved against the live objdef",
      content: {
        "application/json": {
          schema: z.object({
            repository: z.object({ id: z.string(), name: z.string().optional() }),
            sourceId: z.string(),
            categories: z.number(),
            extensions: z
              .array(z.string())
              .nullable()
              .openapi({ description: "Null when DMSApp provides an HTML list" }),
            bindings: z.array(
              z.object({
                bindingId: z.string(),
                templateId: z.string(),
                problems: z.array(z.string()),
                unmapped: z.array(z.string()),
              }),
            ),
          }),
        },
      },
    },
    ...common,
  },
});

const extensionsRoute = createRoute({
  method: "post",
  path: "/api/v1/admin/dvelop/{repoId}/extensions",
  middleware: [requireAdmin] as const,
  request: { params: repoParams },
  responses: {
    200: {
      description: "Create and edit context actions registered for the repository",
      content: { "application/json": { schema: z.object({ extensions: z.array(z.string()) }) } },
    },
    ...common,
  },
});

async function loadContext(c: Context<AppEnv>, repoId: string, docId: string) {
  const { adapter } = configured();
  const [object, categories, all] = await Promise.all([
    adapter.getObject(c.get("dvelopHeaders"), repoId, docId),
    adapter.objectDefinitions(c.get("dvelopHeaders"), repoId),
    bindings(),
  ]);
  return { object, categories, all };
}

export const dvelopRoutes = new OpenAPIHono<AppEnv>()
  .openapi(clientRoute, async (c) => {
    const { adapter, appPath } = configured();
    const { repoId, docId, mode } = c.req.valid("query");
    try {
      await adapter.getObject(c.get("dvelopHeaders"), repoId, docId);
    } catch (error) {
      if (error instanceof DmsSessionExpiredError) return c.redirect(adapter.loginUrl(clientRedirect(c)), 302);
      if (!(error instanceof DmsNotFoundError)) throw error;
    }
    return c.redirect(`${appPath}/dms/dvelop?${new URLSearchParams({ repoId, docId, mode })}`, 302);
  })
  .openapi(templatesRoute, async (c) => {
    const { repoId, docId } = c.req.valid("param");
    try {
      const { object, categories, all } = await loadContext(c, repoId, docId);
      const matching = all.filter((binding) => matchesCreate(binding, object, categories));
      return c.json(
        { context: contextOf(repoId, object, categories), templates: choicesOf(matching, categories) },
        200,
      );
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(prefillRoute, async (c) => {
    const { adapter } = configured();
    const { repoId, docId } = c.req.valid("param");
    const { bindingId, version } = c.req.valid("query");
    const headers = c.get("dvelopHeaders");
    try {
      const { object, categories, all } = await loadContext(c, repoId, docId);
      const binding = all.find((entry) => entry.bindingId === bindingId);
      const repo = templateRepo();
      const template = binding && repo.templates.get(binding.templateId);
      const target = binding && findCategory(categories, binding.targetCategory);
      const [choice] = binding ? choicesOf([binding], categories) : [];
      if (!binding || !template || !target || !choice) {
        return c.json({ error: "The binding does not match the DMS object" }, 404);
      }
      const fields = fieldsOf(template, target, binding);
      const context = contextOf(repoId, object, categories);
      const source = findCategory(categories, object.category);
      const metadata = source ? contextProperties(object, source, binding) : {};
      if (version) {
        const revisions = await adapter.versions(headers, repoId, docId);
        const envelope = await versionEnvelope(
          adapter,
          headers,
          revisions.find(({ id }) => id === version),
        );
        if (!envelope || !matchesEdit(binding, envelope.templateId, object, categories)) {
          return c.json({ error: "The selected revision has no matching NeoReport envelope" }, 422);
        }
        const payload = prefillFromDms(template.schema, metadata, {
          payload: versionPayload(repo, template, envelope.payload),
          internalOnly: true,
        });
        return c.json({ context, binding: choice, payload, missing: [], fields }, 200);
      }
      if (!matchesCreate(binding, object, categories)) {
        return c.json({ error: "The binding does not match the DMS object" }, 404);
      }
      const payload = prefillFromDms(template.schema, metadata);
      const parentId = isFolder(object, categories) ? object.id : undefined;
      const { values } = writeProperties(extractDmsProperties(template.schema, payload), target, binding);
      const missing = await adapter.validate(headers, repoId, { category: target, properties: values, parentId }).then(
        () => [],
        (error: unknown) => {
          if (error instanceof DmsValidationError) return fieldErrors(error, fields, target);
          throw error;
        },
      );
      return c.json({ context, binding: choice, payload, missing, fields }, 200);
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(envelopeRoute, async (c) => {
    const { adapter } = configured();
    const { repoId, docId } = c.req.valid("param");
    const headers = c.get("dvelopHeaders");
    try {
      const [{ object, categories, all }, versions] = await Promise.all([
        loadContext(c, repoId, docId),
        adapter.versions(headers, repoId, docId),
      ]);
      const [current] = versions;
      if (!current?.mainblobHref) return c.json({ error: "The DMS object has no PDF main file" }, 422);
      const envelope = await versionEnvelope(adapter, headers, current);
      if (!envelope) return c.json({ error: "The PDF has no NeoReport envelope" }, 422);
      const editable = all.filter((binding) => matchesEdit(binding, envelope.templateId, object, categories));
      return c.json(
        {
          context: contextOf(repoId, object, categories),
          ...envelope,
          baseVersionId: current.id,
          bindings: choicesOf(editable, categories),
        },
        200,
      );
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(validValuesRoute, async (c) => {
    const { adapter } = configured();
    const { repoId, propertyRef } = c.req.valid("param");
    try {
      const [categories, all] = await Promise.all([
        adapter.objectDefinitions(c.get("dvelopHeaders"), repoId),
        bindings(),
      ]);
      const binding = all.find(({ bindingId }) => bindingId === c.req.valid("json").bindingId);
      const template = binding && templateRepo().templates.get(binding.templateId);
      const target = binding && findCategory(categories, binding.targetCategory);
      const field =
        binding && template && target
          ? fieldsOf(template, target, binding).find(({ name }) => name === propertyRef)
          : undefined;
      if (!field || !target) return c.json({ error: "The property is not mapped for this binding" }, 404);
      const values = await adapter.validValues(c.get("dvelopHeaders"), repoId, field.propertyId, target.id);
      return c.json({ values: values ?? null }, 200);
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(documentsRoute, async (c) => {
    const { adapter } = configured();
    const { repoId } = c.req.valid("param");
    const {
      contextDocId,
      bindingId,
      mode,
      payload,
      renderId,
      expectedVersion,
      alterationText,
      internalChanges,
      ...body
    } = c.req.valid("json");
    c.set("auditDmsVersion", mode === "version");
    const headers = c.get("dvelopHeaders");
    const userId = c.get("user").id;
    const repo = templateRepo();
    const binding = (await bindings(repo)).find((entry) => entry.bindingId === bindingId);
    const template = binding && repo.templates.get(binding.templateId);
    if (!binding || !template) return c.json({ error: "Unknown binding" }, 404);
    const details = validatePayload(template, payload, repo.validator);
    if (details.length > 0) return c.json({ error: "Invalid payload", details }, 422);
    if (mode === "version" && !expectedVersion) {
      return c.json({ error: "A new version needs expectedVersion", details: [] }, 422);
    }
    const fileName = body.fileName ?? `${template.id}.pdf`;
    const operation = {
      repoId,
      contextDocId,
      bindingId,
      mode,
      fileName,
      expectedVersion,
      alterationText,
      internalChanges,
      payload,
    };
    const canonical = JSON.stringify(operation, (_key, value: unknown) =>
      isRecord(value)
        ? Object.fromEntries(
            Object.keys(value)
              .toSorted()
              .map((key) => [key, value[key]]),
          )
        : value,
    );
    const operationHash = new Bun.CryptoHasher("sha256").update(canonical).digest("hex");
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
            or(
              eq(renders.id, renderId),
              and(eq(renders.dmsOperationHash, operationHash), eq(renders.status, "pending")),
            ),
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
            ...(previous.dmsParentId
              ? { linked: previous.error === null, linkError: previous.error ?? undefined }
              : {}),
          },
          200,
        );
      }
      const locked = attempts.find(({ status }) => status === "pending");
      return locked ? pending(locked.id) : undefined;
    };
    const existing = operationResult(await findAttempts(database));
    if (existing) return existing;

    let object: DvelopObject;
    let categories: DvelopCategory[];
    let target: DvelopCategory | undefined;
    let properties: Record<string, string[]>;
    let parentId: string | undefined;
    try {
      [object, categories] = await Promise.all([
        adapter.getObject(headers, repoId, contextDocId),
        adapter.objectDefinitions(headers, repoId),
      ]);
      target = findCategory(categories, binding.targetCategory);
      if (!target || (mode === "new" && !matchesCreate(binding, object, categories))) {
        return c.json({ error: "The binding does not match the DMS object", details: [] }, 422);
      }
      parentId = mode === "new" && isFolder(object, categories) ? object.id : undefined;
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
      properties = values;
      if (mode === "version") {
        const [current] = await adapter.versions(headers, repoId, object.id);
        if (current?.id !== expectedVersion) {
          return c.json({ error: "The DMS revision changed", renderId, reason: "revision-conflict" }, 409);
        }
        const envelope = await versionEnvelope(adapter, headers, current);
        if (!envelope || !matchesEdit(binding, envelope.templateId, object, categories)) {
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
          Object.entries(values).filter(([id]) =>
            internalIds.has(id) ? changedIds.has(id) : Object.hasOwn(delta, id),
          ),
        );
      }
      await adapter.validate(
        headers,
        repoId,
        mode === "new"
          ? { category: target, properties, parentId }
          : { category: target, properties, objectId: object.id },
      );
    } catch (error) {
      if (error instanceof DmsValidationError && target && binding) {
        const fields = fieldsOf(template, target, binding);
        return c.json(
          {
            error: "DMS validation failed",
            details: fieldErrors(error, fields, target).map(({ label, property, message }) =>
              property ? { property, message } : { message: `${label}: ${message}` },
            ),
          },
          422,
        );
      }
      return failure(c, error);
    }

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
  })
  .openapi(linkRoute, async (c) => {
    const { adapter } = configured();
    const { repoId, docId } = c.req.valid("param");
    const [row] = await database
      .select({ id: renders.id, parentId: renders.dmsParentId })
      .from(renders)
      .where(
        and(
          eq(renders.id, c.req.valid("json").renderId),
          eq(renders.userId, c.get("user").id),
          eq(renders.dms, "dvelop"),
          eq(renders.status, "succeeded"),
          eq(renders.dmsRepositoryId, repoId),
          eq(renders.dmsObjectId, docId),
        ),
      );
    if (!row?.parentId) return c.json({ error: "Unknown render with folder link" }, 404);
    try {
      await adapter.linkToFolder(c.get("dvelopHeaders"), repoId, row.parentId, docId);
      await database.update(renders).set({ error: null }).where(eq(renders.id, row.id));
      return c.json({ linked: true as const }, 200);
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(installationRoute, async (c) => {
    const { adapter } = configured();
    const { repoId } = c.req.valid("param");
    const headers = c.get("dvelopHeaders");
    try {
      const [repository, source, categories, extensions, all] = await Promise.all([
        adapter.repository(headers, repoId),
        adapter.source(headers, repoId),
        adapter.objectDefinitions(headers, repoId),
        adapter.extensions(headers),
        bindings(),
      ]);
      const report = all.map((binding) => {
        const template = templateRepo().templates.get(binding.templateId);
        const target = findCategory(categories, binding.targetCategory);
        const problems = [
          ...(template ? [] : [`Vorlage ${binding.templateId} fehlt im Repository`]),
          ...(target ? [] : [`Zielkategorie ${binding.targetCategory} fehlt im objdef`]),
          ...binding.sourceCategories.flatMap((ref) =>
            findCategory(categories, ref) ? [] : [`Quellkategorie ${ref} fehlt im objdef`],
          ),
          ...Object.entries(binding.properties).flatMap(([name, ref]) =>
            target && !findProperty(target, name, binding)
              ? [`Property ${ref} für ${name} fehlt in der Zielkategorie`]
              : [],
          ),
        ];
        const unmapped =
          template && target
            ? schemaMappings(template.schema).flatMap(({ write }) =>
                write && !findProperty(target, write, binding) ? [write] : [],
              )
            : [];
        return { bindingId: binding.bindingId, templateId: binding.templateId, problems, unmapped };
      });
      return c.json(
        {
          repository,
          sourceId: source.id,
          categories: categories.length,
          extensions: extensions ?? null,
          bindings: report,
        },
        200,
      );
    } catch (error) {
      return failure(c, error);
    }
  })
  .openapi(extensionsRoute, async (c) => {
    const { adapter, appPath, origin } = configured();
    const { repoId } = c.req.valid("param");
    const headers = c.get("dvelopHeaders");
    try {
      const [categories, all] = await Promise.all([adapter.objectDefinitions(headers, repoId), bindings()]);
      const ids = (refs: string[]) => [...new Set(refs.flatMap((ref) => findCategory(categories, ref)?.id ?? []))];
      const entry = `${appPath}${clientPath}?repoId={repository.id}&docId={dmsobject.property_document_id}`;
      const repository = { propertyId: "repository.id", operator: "or", values: [repoId] };
      const extensions = [
        {
          id: `neoreport.${repoId}.create`,
          context: "DmsObjectDetailsContextAction",
          uriTemplate: `${entry}&mode=create`,
          captions: [
            { culture: "de", caption: "Mit NeoReport erstellen" },
            { culture: "en", caption: "Create with NeoReport" },
          ],
          activationConditions: [
            repository,
            {
              propertyId: "dmsobject.property_category",
              operator: "or",
              values: ids(all.flatMap(({ sourceCategories }) => sourceCategories)),
            },
          ],
        },
        {
          id: `neoreport.${repoId}.edit`,
          context: "DmsObjectDetailsContextAction",
          uriTemplate: `${entry}&mode=edit`,
          captions: [
            { culture: "de", caption: "Mit NeoReport bearbeiten" },
            { culture: "en", caption: "Edit with NeoReport" },
          ],
          activationConditions: [
            repository,
            {
              propertyId: "dmsobject.property_category",
              operator: "or",
              values: ids(all.map(({ targetCategory }) => targetCategory)),
            },
            { propertyId: "dmsobject.type", operator: "or", values: ["Document"] },
          ],
        },
      ];
      for (const extension of extensions) {
        // oxlint-disable-next-line no-await-in-loop -- WHY: commit each DMS receipt before attempting the next action
        await database.transaction(async (tx) => {
          // WHY: concurrent replacements must agree on the current DMS-issued Location
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${origin}:${extension.id}`}, 0))`);
          const [previous] = await tx
            .select({ location: dvelopExtension.location })
            .from(dvelopExtension)
            .where(and(eq(dvelopExtension.origin, origin), eq(dvelopExtension.id, extension.id)));
          const location = await adapter.registerExtension(headers, extension, previous?.location);
          await tx
            .insert(dvelopExtension)
            .values({ origin, id: extension.id, location })
            .onConflictDoUpdate({ target: [dvelopExtension.origin, dvelopExtension.id], set: { location } });
        });
      }
      return c.json({ extensions: extensions.map(({ id }) => id) }, 200);
    } catch (error) {
      return failure(c, error);
    }
  });
