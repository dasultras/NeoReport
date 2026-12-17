import { join } from "node:path";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import {
  type Binding,
  type DvelopCategory,
  type DvelopObject,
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
import { account, dmsIdentity, dvelopExtension, render as renders, user as users } from "@neoreport/shared/db/schema";
import {
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  extractDmsProperties,
  prefillFromDms,
  schemaMappings,
} from "@neoreport/shared/dms";
import { parseEnv } from "@neoreport/shared/env";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { database } from "./db";
import { dmsMappings, dmsOrigin, loginPolicy, dmsAccountId, linkRequest, linkDmsAccount } from "./dms-access";
import { failure, fieldErrors, fieldsOf, versionEnvelope, writeDocument } from "./dvelop-documents";
import { versionPayload } from "./dms-documents";
import { errorSchema } from "./errors";
import { type AppEnv, provisionMembership, requireAdmin, requireAction, requireWriter } from "./rbac";
import { usableTemplate } from "./template-access";
import { type TemplateRepo, payloadMaxBytes, templateRepos } from "./templates";

const env = parseEnv(process.env);
const dvelop =
  env.DMS_ADAPTER === "dvelop" && dmsOrigin
    ? {
        adapter: createDvelopAdapter({ baseUrl: env.DVELOP_BASE_URL, appPath: env.DVELOP_APP_PATH }),
        appPath: env.DVELOP_APP_PATH,
        origin: dmsOrigin,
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

export async function dvelopUser(c: Context<AppEnv>, platform?: AppEnv["Variables"]["user"]) {
  if (!dvelop) return undefined;
  const path = c.req.path;
  const platformUserId = platform?.id;
  const isMe = path === "/api/v1/me";
  const dvelopRoute = path.startsWith("/api/v1/dms/dvelop/") || path.startsWith("/api/v1/admin/dvelop/");
  const headers = new Headers(c.req.raw.headers);
  if (!dvelopRoute && !dvelop.adapter.hasSession(headers)) return undefined;
  const isClient = path === clientPath;
  if (!platformUserId && (await loginPolicy(database))?.requireOidc) {
    if (isClient) {
      const search = new URLSearchParams({
        dvelopRepo: c.req.query("repoId") ?? "",
        dvelopDoc: c.req.query("docId") ?? "",
        mode: c.req.query("mode") === "edit" ? "edit" : "create",
      });
      return c.redirect(`${dvelop.appPath}/anmelden?${search}`, 302);
    }
    c.header("X-NeoReport-Login", "oidc");
    return c.json({ error: "OIDC sign-in required" }, 401);
  }
  const supplemental = platformUserId && !dvelopRoute;
  if (supplemental && path.startsWith("/api/v1/admin/")) return undefined;
  const mappings = await dmsMappings(database);
  if (supplemental && !isMe && !mappings.length) return undefined;
  let identity;
  try {
    identity = await dvelop.adapter.validateSession(headers, isClient ? clientRedirect(c) : undefined);
  } catch (error) {
    if (supplemental) return undefined;
    if (!(error instanceof DmsSessionExpiredError)) throw error;
    c.header("X-NeoReport-Login", "dvelop");
    return isClient
      ? c.redirect(error.loginUrl, 302)
      : c.json({ error: "d.velop session expired", loginUrl: error.loginUrl }, 401);
  }
  const link = {
    id: dmsAccountId(dvelop.origin, identity.id),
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
  if (!linked || isMe) {
    const profile = {
      id: link.id,
      origin: dvelop.origin,
      subject: identity.id,
      name: identity.name,
      email: identity.email,
    };
    await database
      .insert(dmsIdentity)
      .values(profile)
      .onConflictDoUpdate({
        target: dmsIdentity.id,
        set: { name: identity.name, email: identity.email },
        setWhere: sql`${dmsIdentity.name} <> ${identity.name} or ${dmsIdentity.email} <> ${identity.email}`,
      });
  }
  if (platform && (!linked || linked.user.id !== platform.id)) {
    const request = { origin: dvelop.origin, id: identity.id, userId: platform.id };
    if (
      !linked &&
      platform.emailVerified &&
      !identity.email.toLowerCase().endsWith("@dvelop.invalid") &&
      platform.email.toLowerCase() === identity.email.toLowerCase()
    ) {
      await linkDmsAccount(database, platform.id, request, null, "dms.link.auto");
      [linked] = await findLinkedUser();
    }
    if (linked?.user.id !== platform.id) {
      if (isMe) c.set("dmsLink", { ...request, name: identity.name, email: identity.email, assigned: !!linked });
      if (isClient) return c.redirect(dvelop.appPath + "/verknuepfen" + new URL(c.req.url).search, 302);
    }
  }
  if (!linked && !platformUserId) {
    await database.transaction(async (tx) => {
      const id = crypto.randomUUID();
      // INVARIANT: a DMS-only login must not reserve the email used by Better Auth for OIDC.
      await tx.insert(users).values({ id, name: identity.name, email: id + "@dvelop.invalid" });
      const [claimed] = await tx
        .insert(account)
        .values({ ...link, userId: id })
        .onConflictDoNothing({ target: account.id })
        .returning({ id: account.id });
      if (!claimed) {
        await tx.delete(users).where(eq(users.id, id));
        return;
      }
      await tx.update(dmsIdentity).set({ localUserId: id }).where(eq(dmsIdentity.id, link.id));
      await provisionMembership(tx, id);
    });
    [linked] = await findLinkedUser();
  }
  if (!linked || (platformUserId && linked.user.id !== platformUserId)) {
    if (supplemental) return undefined;
    return c.json({ error: "Forbidden" }, 403);
  }
  const useGroups = mappings
    .filter(({ groups }) => groups === "all" || groups.some((id) => identity.groups.includes(id)))
    .map(({ key }) => key);
  const user = linked.user.email.endsWith("@dvelop.invalid") ? { ...linked.user, email: identity.email } : linked.user;
  return { user, headers: supplemental ? undefined : headers, useGroups };
}

type RepoBinding = Binding & { repo: TemplateRepo };
const bindingCache = new WeakMap<TemplateRepo, Promise<RepoBinding[]>>();

async function readBindings(repo: TemplateRepo): Promise<RepoBinding[]> {
  const files = [
    { path: "dms-bindings.json", id: undefined },
    ...[...repo.templates.values()].map(({ path, id }) => ({ path: `${path}/dms-bindings.json`, id })),
  ].filter(({ path }) => repo.files.has(path));
  const lists = await Promise.all(
    files.map(async ({ path, id }) => {
      return bindingsSchema.parse(await Bun.file(join(repo.dir, path)).json()).map((binding) => {
        const templateId = id ?? binding.templateId;
        if (!templateId || (id && binding.templateId && binding.templateId !== id)) {
          throw new Error(`${path}: binding ${binding.bindingId} needs the template ID`);
        }
        return { ...binding, templateId, repo };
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

async function bindings(): Promise<RepoBinding[]> {
  const lists = await Promise.all(
    [...templateRepos.values()].map((repo) => {
      const cached = bindingCache.get(repo) ?? readBindings(repo);
      bindingCache.set(repo, cached);
      return cached;
    }),
  );
  return lists.flat();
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

function choicesOf(list: RepoBinding[], categories: DvelopCategory[]) {
  return list.flatMap((binding) => {
    const { repo } = binding;
    const template = repo.templates.get(binding.templateId);
    const target = findCategory(categories, binding.targetCategory);
    if (!template || !target) return [];
    return [
      {
        bindingId: binding.bindingId,
        templateRepoId: repo.source.id,
        templateId: template.id,
        title: binding.title ?? template.title,
        templateTitle: template.title,
        targetCategory: { id: target.id, name: target.displayName },
      },
    ];
  });
}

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
  templateRepoId: z.string(),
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
  request: {
    params: objectParams,
    query: z.object({ templateRepoId: z.string(), bindingId: z.string(), version: z.string().optional() }),
  },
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
            templateRepoId: z.string(),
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
    body: {
      required: true,
      content: { "application/json": { schema: z.object({ templateRepoId: z.string(), bindingId: z.string() }) } },
    },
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
  middleware: [bodyLimit({ maxSize: payloadMaxBytes }), requireWriter] as const,
  request: {
    params: repoParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            contextDocId: z.string(),
            templateRepoId: z.string(),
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
  middleware: [requireAction("repositories")] as const,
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
                templateRepoId: z.string(),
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
  middleware: [requireAction("repositories")] as const,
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
  return {
    object,
    categories,
    all: all.filter((binding) => usableTemplate(binding.repo, binding.templateId, c.get("templateGroups"))),
  };
}

const linkResponses = {
  204: { description: "Linked" },
  401: { description: "Session expired" },
  409: { description: "Identity or account changed" },
};
export const dvelopRoutes = new OpenAPIHono<AppEnv>()
  .openapi(
    createRoute({
      method: "post",
      path: "/api/v1/dms-link",
      request: { body: { required: true, content: { "application/json": { schema: linkRequest } } } },
      responses: linkResponses,
    }),
    async (c) => {
      const request = c.req.valid("json");
      const { adapter } = configured();
      const userId = c.get("user").id;
      if (request.userId !== userId || request.origin !== dmsOrigin) return c.body(null, 409);
      try {
        const identity = await adapter.validateSession(c.req.raw.headers);
        if (identity.id !== request.id) return c.body(null, 409);
      } catch (error) {
        if (!(error instanceof DmsSessionExpiredError)) throw error;
        c.header("X-NeoReport-Login", "dvelop");
        return c.body(null, 401);
      }
      return (await linkDmsAccount(database, userId, request, null, "dms.link.confirm"))
        ? c.body(null, 204)
        : c.body(null, 409);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/dms-link",
      middleware: requireAdmin,
      request: {
        body: {
          required: true,
          content: {
            "application/json": { schema: linkRequest.extend({ previousUserId: z.string().min(1).nullable() }) },
          },
        },
      },
      responses: linkResponses,
    }),
    async (c) => {
      const { previousUserId, ...request } = c.req.valid("json");
      return (await linkDmsAccount(database, c.get("user").id, request, previousUserId, "dms.link.admin"))
        ? c.body(null, 204)
        : c.body(null, 409);
    },
  )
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
    const { templateRepoId, bindingId, version } = c.req.valid("query");
    const headers = c.get("dvelopHeaders");
    try {
      const { object, categories, all } = await loadContext(c, repoId, docId);
      const binding = all.find((entry) => entry.repo.source.id === templateRepoId && entry.bindingId === bindingId);
      const repo = binding?.repo;
      const template = binding && usableTemplate(binding.repo, binding.templateId, c.get("templateGroups"));
      const target = binding && findCategory(categories, binding.targetCategory);
      const [choice] = binding ? choicesOf([binding], categories) : [];
      if (!binding || !repo || !template || !target || !choice) {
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
        if (
          !envelope ||
          envelope.templateRepoId !== templateRepoId ||
          !matchesEdit(binding, envelope.templateId, object, categories)
        ) {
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
      const editable = all.filter(
        (binding) =>
          binding.repo.source.id === envelope.templateRepoId &&
          matchesEdit(binding, envelope.templateId, object, categories),
      );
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
      const binding = all.find(
        ({ repo, bindingId }) =>
          repo.source.id === c.req.valid("json").templateRepoId && bindingId === c.req.valid("json").bindingId,
      );
      const template = binding && usableTemplate(binding.repo, binding.templateId, c.get("templateGroups"));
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
    const request = { ...c.req.valid("param"), ...c.req.valid("json") };
    c.set("auditDmsVersion", request.mode === "version");
    const binding = (await bindings()).find(
      (entry) => entry.repo.source.id === request.templateRepoId && entry.bindingId === request.bindingId,
    );
    const template = binding && usableTemplate(binding.repo, binding.templateId, c.get("templateGroups"));
    if (!binding || !template) return c.json({ error: "Unknown binding" }, 404);
    return writeDocument(c, { adapter, repo: binding.repo, template, binding }, request);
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
        const template = binding.repo.templates.get(binding.templateId);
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
        return {
          templateRepoId: binding.repo.source.id,
          bindingId: binding.bindingId,
          templateId: binding.templateId,
          problems,
          unmapped,
        };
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
