import {
  DmsConflictError,
  DmsNotFoundError,
  DmsSessionExpiredError,
  DmsValidationError,
  type DmsProperties,
  type DmsStoreResult,
} from "@neoreport/shared/dms";
import { z } from "zod";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const href = z.object({ href: z.string() }).optional();
const propertyField = z.object({
  id: z.string(),
  uniqueId: z.string().default(""),
  displayName: z.string(),
  dataType: z.number().optional(),
  isList: z.boolean().optional(),
  isSystemProperty: z.boolean().optional(),
});
const objectDefinition = z.object({
  id: z.string(),
  uniqueId: z.string().default(""),
  displayName: z.string(),
  objectType: z.number(),
  propertyFields: z.array(propertyField).default([]),
});
const mappingObject = z.object({
  id: z.string(),
  _links: z.object({ mainblobcontent: href }).optional(),
  sourceProperties: z
    .array(
      z.object({ key: z.string(), value: z.string().nullish(), values: z.record(z.string(), z.string()).nullish() }),
    )
    .default([]),
  sourceCategories: z.array(z.string()).default([]),
});
const versionList = z.object({
  versions: z.array(
    z.object({
      id: z.string(),
      creationDate: z.iso.datetime({ offset: true }),
      alterationText: z.string().nullish(),
      _links: z.object({ mainblobcontent: href }).optional(),
    }),
  ),
});
const scimUser = z.object({
  id: z.string().min(1),
  userName: z.string().nullish(),
  displayName: z.string().nullish(),
  emails: z.array(z.object({ value: z.string() })).nullish(),
  groups: z.array(z.object({ value: z.string() })).nullish(),
});
const validationFailure = z.object({
  message: z.string().optional(),
  details: z.string().optional(),
  propertyFieldId: z.string().optional(),
});
const writeResponse = z.object({
  responseDetails: z
    .array(
      z.object({
        code: z.string(),
        title: z.string().nullish(),
        data: z.object({ sourceItemId: z.string().nullish() }).nullish(),
      }),
    )
    .optional(),
});
const linkFailures = z.object({
  linkDocumentErrorPageModels: z
    .array(
      z.object({
        dmsObjectId: z.string(),
        errorPageModel: z.object({ reason: z.string().optional(), errorCode: z.number().optional() }),
      }),
    )
    .default([]),
});

export const bindingsSchema = z.array(
  z.object({
    bindingId: z.string().regex(/^[\w-]+$/),
    templateId: z.string().optional(),
    title: z.string().optional(),
    sourceCategories: z.array(z.string()).min(1),
    targetCategory: z.string(),
    propertyFilters: z.array(z.object({ property: z.string(), pattern: z.string() })).default([]),
    properties: z.record(z.string(), z.string()).default({}),
  }),
);

export type Binding = Omit<z.infer<typeof bindingsSchema>[number], "templateId"> & { templateId: string };
export type DvelopCategory = z.infer<typeof objectDefinition>;
export type DvelopProperty = z.infer<typeof propertyField>;
export type DvelopUser = { id: string; name: string; email: string; groups: string[] };
export type DvelopObject = {
  id: string;
  category: string;
  properties: Record<string, string[]>;
  mainblobHref?: string;
};
export type DvelopVersion = { id: string; alterationText: string; mainblobHref?: string };
export type DvelopExtension = { id: string; context: string; uriTemplate: string; [key: string]: unknown };
export type DvelopStoreResult = DmsStoreResult & { warnings?: { code: string; message: string; property?: string }[] };

export class DvelopWriteUncertainError extends Error {
  constructor(cause?: unknown) {
    super("d.velop write outcome is unknown", { cause });
  }
}

const dossier = 1;
const alreadyLinked = 71;
const noValueList = 254;
const folderMimeType = "application/vnd.dvelop.folder";
const extensionsPath = "/dms/extensions";
const requestTimeoutMs = 15_000;
const writeTimeoutMs = 30_000;

export function isLocalPath(value: string): boolean {
  return /^\/(?![/\\])/.test(value) && new URL(value, "http://local.invalid").origin === "http://local.invalid";
}

export function findCategory(categories: DvelopCategory[], ref: string): DvelopCategory | undefined {
  return categories.find(({ id, uniqueId }) => id === ref || (uniqueId !== "" && uniqueId === ref));
}

export function isFolder(object: DvelopObject, categories: DvelopCategory[]): boolean {
  return (
    findCategory(categories, object.category)?.objectType === dossier ||
    object.properties.property_filemimetype?.[0] === folderMimeType
  );
}

export function findProperty(category: DvelopCategory, name: string, binding?: Binding): DvelopProperty | undefined {
  const mapped = binding?.properties[name];
  const ref = mapped ?? name;
  const field = category.propertyFields.find(({ id, uniqueId }) => id === ref || (uniqueId !== "" && uniqueId === ref));
  return (
    field ??
    (mapped === undefined ? category.propertyFields.find(({ displayName }) => displayName === name) : undefined)
  );
}

export function matchesCreate(binding: Binding, object: DvelopObject, categories: DvelopCategory[]): boolean {
  const category = findCategory(categories, object.category);
  if (!category || !binding.sourceCategories.some((ref) => findCategory(categories, ref)?.id === category.id)) {
    return false;
  }
  return binding.propertyFilters.every(({ property, pattern }) => {
    const field = findProperty(category, property, binding);
    const values = field ? (object.properties[field.id] ?? []) : [];
    return values.some((value) => new RegExp(pattern).test(value));
  });
}

export function matchesEdit(
  binding: Binding,
  templateId: string,
  object: DvelopObject,
  categories: DvelopCategory[],
): boolean {
  return (
    binding.templateId === templateId &&
    findCategory(categories, binding.targetCategory)?.id === object.category &&
    !isFolder(object, categories)
  );
}

export function contextProperties(
  object: DvelopObject,
  category: DvelopCategory,
  binding: Binding,
): Record<string, string | string[]> {
  const properties: Record<string, string | string[]> = {};
  const names = (field: DvelopProperty) => [
    ...(Object.hasOwn(binding.properties, field.displayName) ? [] : [field.displayName]),
    ...Object.keys(binding.properties).filter((name) => findProperty(category, name, binding) === field),
  ];
  for (const field of category.propertyFields) {
    const values = object.properties[field.id];
    if (!values?.length) continue;
    for (const name of names(field)) properties[name] = field.isList ? values : values[0]!;
  }
  return properties;
}

export function writeProperties(
  properties: DmsProperties,
  category: DvelopCategory,
  binding: Binding,
): { values: Record<string, string[]>; unmapped: string[] } {
  const values: Record<string, string[]> = {};
  const unmapped: string[] = [];
  for (const [name, value] of Object.entries(properties)) {
    const field = findProperty(category, name, binding);
    if (field) values[field.id] = (Array.isArray(value) ? value : [value]).map(String);
    else unmapped.push(name);
  }
  return { values, unmapped };
}

function segment(value: string): string {
  if (!/^[\w-]+$/.test(value)) throw new DmsNotFoundError(`Invalid d.velop id: ${value}`);
  return value;
}

function sessionToken(headers: Headers): string | undefined {
  const bearer = headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const cookie = headers.get("Cookie")?.match(/(?:^|;\s*)AuthSessionId=([^;]+)/)?.[1];
  if (bearer) return bearer;
  if (!cookie) return undefined;
  try {
    return decodeURIComponent(cookie);
  } catch {
    return undefined;
  }
}

function slotValues(propertyId: string, values: Record<string, string>): string[] {
  return Object.entries(values)
    .toSorted(([a], [b]) => Number(a) - Number(b))
    .map(([slot, value], index) => {
      if (slot !== String(index + 1)) throw new Error(`d.velop property ${propertyId} has non-contiguous slots`);
      return value;
    });
}

const sourceId = (repoId: string) => `/dms/r/${segment(repoId)}/source`;
const repoPath = (repoId: string, path = "") => `/dms/r/${segment(repoId)}${path}`;
const sourceProperties = (properties: Record<string, string[]>) =>
  Object.entries(properties).map(([key, values]) => ({ key, values }));

async function ok(response: Response, path: string): Promise<Response> {
  if (response.ok) return response;
  throw new Error(`d.velop ${path} failed with ${response.status}: ${await response.text()}`);
}

async function writeWarnings(response: Response): Promise<Pick<DvelopStoreResult, "warnings">> {
  if (!response.headers.get("Content-Type")?.includes("json")) return {};
  const parsed = writeResponse.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    return {
      warnings: [{ code: "unreadable-dms-response", message: "Die DMS-Rückmeldung konnte nicht gelesen werden." }],
    };
  }
  const warnings = parsed.data.responseDetails?.map(({ code, title, data }) => ({
    code,
    message: title || code,
    property: data?.sourceItemId ?? undefined,
  }));
  return warnings?.length ? { warnings } : {};
}

async function writeReceipt(
  response: Response,
  stored: DmsStoreResult,
  onReceipt: ((receipt: DvelopStoreResult) => Promise<void>) | undefined,
): Promise<DvelopStoreResult> {
  await onReceipt?.(stored);
  const { warnings } = await writeWarnings(response);
  if (!warnings) return stored;
  const receipt = { ...stored, warnings };
  await onReceipt?.(receipt);
  return receipt;
}

export function createDvelopAdapter({
  baseUrl,
  appPath,
  fetchImpl = fetch,
}: {
  baseUrl: string;
  appPath: string;
  fetchImpl?: Fetch;
}) {
  const origin = new URL(baseUrl).origin;
  const activeVersionUpdates = new Set<string>();

  function loginUrl(redirect?: string): string {
    const target = redirect !== undefined && isLocalPath(redirect) ? redirect : `${appPath}/`;
    return `/identityprovider/login?redirect=${encodeURIComponent(target)}`;
  }

  // INVARIANT: every link the DMS returns stays on the configured origin and inside the DMSApp
  function trustedPath(link: string, prefix = "/dms/"): string {
    const url = new URL(link, origin);
    const path = `${url.pathname}${url.search}`;
    if (url.origin !== origin || !(isLocalPath(link) || link.startsWith(`${origin}/`)) || !path.startsWith(prefix)) {
      throw new Error(`Untrusted DMS link: ${link}`);
    }
    return path;
  }

  function trustedExtensionUrl(location: string): URL {
    const url = new URL(trustedPath(location, `${extensionsPath}/`), origin);
    if (!/^[\w.-]+$/.test(url.pathname.slice(extensionsPath.length + 1))) {
      throw new Error("Untrusted DMS extension Location");
    }
    return url;
  }

  async function request(headers: Headers, path: string, init: RequestInit = {}): Promise<Response> {
    const token = sessionToken(headers);
    if (!token) throw new DmsSessionExpiredError(loginUrl());
    const response = await fetchImpl(`${origin}${path}`, {
      ...init,
      redirect: "manual",
      signal: init.signal ?? AbortSignal.timeout(requestTimeoutMs),
      headers: {
        Accept: "application/hal+json, application/json",
        ...init.headers,
        Authorization: `Bearer ${token}`,
        ...(init.method && init.method !== "GET" && init.method !== "HEAD" && { Origin: origin }),
      },
    });
    if (response.status === 401) throw new DmsSessionExpiredError(loginUrl());
    if (response.status === 404) throw new DmsNotFoundError(`d.velop ${init.method ?? "GET"} ${path} returned 404`);
    return response;
  }

  async function get<T extends z.ZodType>(headers: Headers, path: string, schema: T): Promise<z.infer<T>> {
    return schema.parse(await (await ok(await request(headers, path), path)).json());
  }

  async function send(
    headers: Headers,
    method: string,
    path: string,
    body: unknown,
    type = "application/json",
    signal?: AbortSignal,
  ) {
    return request(headers, path, { method, body: JSON.stringify(body), headers: { "Content-Type": type }, signal });
  }

  async function write(headers: Headers, method: "POST" | "PUT", path: string, body: unknown) {
    let response: Response;
    try {
      response = await send(headers, method, path, body, "application/hal+json", AbortSignal.timeout(writeTimeoutMs));
    } catch (error) {
      if (error instanceof DmsSessionExpiredError || error instanceof DmsNotFoundError) throw error;
      throw new DvelopWriteUncertainError(error);
    }
    if (!response.ok && (response.status < 400 || response.status === 408 || response.status >= 500)) {
      throw new DvelopWriteUncertainError(`${method} ${path} returned ${response.status}`);
    }
    return ok(response, path);
  }

  async function versions(headers: Headers, repoId: string, objectId: string): Promise<DvelopVersion[]> {
    const { versions: list } = await get(headers, repoPath(repoId, `/o2m/${segment(objectId)}/v`), versionList);
    return list
      .toSorted((a, b) => Date.parse(b.creationDate) - Date.parse(a.creationDate))
      .map((version) => ({
        id: version.id,
        alterationText: version.alterationText ?? "",
        mainblobHref: version["_links"]?.mainblobcontent?.href,
      }));
  }

  async function upload(headers: Headers, repoId: string, pdf: ArrayBuffer): Promise<string> {
    const path = repoPath(repoId, "/blob/chunk");
    const response = await ok(
      await request(headers, path, {
        method: "POST",
        body: pdf,
        headers: { "Content-Type": "application/octet-stream" },
      }),
      path,
    );
    const location = response.headers.get("Location");
    if (!location) throw new Error("d.velop blob upload returned no Location");
    return trustedPath(location, `${path}/`);
  }

  async function linkToFolder(headers: Headers, repoId: string, parentId: string, objectId: string): Promise<void> {
    const path = repoPath(repoId, `/o2m/${segment(parentId)}/children`);
    const response = await ok(
      await send(headers, "POST", path, { dmsObjectIds: [segment(objectId)] }, "application/hal+json"),
      path,
    );
    if (response.status !== 207) return;
    const failure = linkFailures
      .parse(await response.json())
      .linkDocumentErrorPageModels.find(
        ({ dmsObjectId, errorPageModel }) => dmsObjectId === objectId && errorPageModel.errorCode !== alreadyLinked,
      );
    if (failure) throw new Error(failure.errorPageModel.reason ?? "The folder link failed");
  }

  const detailsHref = (repoId: string, objectId: string) => `${origin}${repoPath(repoId, `/o2m/${segment(objectId)}`)}`;

  return {
    name: "dvelop",
    loginUrl,
    hasSession: (headers: Headers) => sessionToken(headers) !== undefined,
    linkToFolder,
    versions,
    detailsHref,

    async validateSession(headers: Headers, redirect?: string): Promise<DvelopUser> {
      const token = sessionToken(headers);
      const path = "/identityprovider/validate?allowExternalValidation=false";
      const response = token
        ? await fetchImpl(`${origin}${path}`, {
            redirect: "manual",
            signal: AbortSignal.timeout(requestTimeoutMs),
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
          })
        : undefined;
      // UPSTREAM: 401 invalid, 403 external user, 404 deleted user
      if (!response || [401, 403, 404].includes(response.status)) throw new DmsSessionExpiredError(loginUrl(redirect));
      const user = scimUser.parse(await (await ok(response, path)).json());
      return {
        id: user.id,
        name: user.displayName ?? user.userName ?? user.id,
        email: user.emails?.[0]?.value ?? `${user.id}@dvelop.invalid`,
        groups: user.groups?.map(({ value }) => value) ?? [],
      };
    },

    repository: (headers: Headers, repoId: string) =>
      get(headers, repoPath(repoId), z.object({ id: z.string(), name: z.string().optional() })),

    source: (headers: Headers, repoId: string) =>
      get(
        headers,
        repoPath(repoId, "/source"),
        z.object({
          id: z.string(),
          categories: z.array(z.object({ key: z.string() })).default([]),
          properties: z.array(z.object({ key: z.string() })).default([]),
        }),
      ),

    async objectDefinitions(headers: Headers, repoId: string): Promise<DvelopCategory[]> {
      return (
        await get(headers, repoPath(repoId, "/objdef"), z.object({ objectDefinitions: z.array(objectDefinition) }))
      ).objectDefinitions;
    },

    async getObject(headers: Headers, repoId: string, objectId: string): Promise<DvelopObject> {
      const path = repoPath(repoId, `/o2m/${segment(objectId)}?sourceid=${encodeURIComponent(sourceId(repoId))}`);
      const object = await get(headers, path, mappingObject);
      const category = object.sourceCategories[0];
      if (!category) throw new DmsNotFoundError(`d.velop object ${objectId} has no category in the default source`);
      return {
        id: object.id,
        category,
        properties: Object.fromEntries(
          object.sourceProperties.map(({ key, value, values }) => [
            key,
            values ? slotValues(key, values) : value ? [value] : [],
          ]),
        ),
        mainblobHref: object["_links"]?.mainblobcontent?.href,
      };
    },

    async download(headers: Headers, link: string): Promise<ArrayBuffer> {
      const path = trustedPath(link);
      return (await ok(await request(headers, path, { headers: { Accept: "application/pdf" } }), path)).arrayBuffer();
    },

    async validate(
      headers: Headers,
      repoId: string,
      {
        category,
        properties,
        parentId,
        objectId,
      }: { category: DvelopCategory; properties: Record<string, string[]>; parentId?: string; objectId?: string },
    ): Promise<void> {
      const extendedProperties: Record<string, string> = {};
      const multivalueExtendedProperties: Record<string, Record<number, string>> = {};
      const failures = [];
      for (const [property, values] of Object.entries(properties)) {
        const field = category.propertyFields.find(({ id }) => id === property);
        if (!field || field.isSystemProperty) {
          failures.push({ property, message: "Wähle für diese Zuordnung eine erweiterte DMS-Eigenschaft." });
        } else if (field.isList) {
          multivalueExtendedProperties[property] = Object.fromEntries(values.map((value, slot) => [slot + 1, value]));
        } else if (values.length === 1) {
          extendedProperties[property] = values[0]!;
        } else {
          failures.push({ property, message: "Diese DMS-Eigenschaft erwartet einen einzelnen Wert." });
        }
      }
      if (failures.length > 0) throw new DmsValidationError(failures);
      const body = {
        type: objectId ? 1 : 2,
        objectDefinitionId: category.id,
        extendedProperties,
        multivalueExtendedProperties,
        ...(objectId ? { id: objectId } : parentId ? { dossierId: parentId } : {}),
      };
      const path = objectId
        ? repoPath(repoId, `/o2/${segment(objectId)}/update/validate`)
        : repoPath(repoId, "/storevalidate");
      const response = await send(headers, "POST", path, body);
      if (response.status === 400) {
        const failure = validationFailure.parse(await response.json());
        throw new DmsValidationError([
          { property: failure.propertyFieldId ?? "", message: failure.details ?? failure.message ?? "Ungültig" },
        ]);
      }
      await ok(response, path);
    },

    async validValues(
      headers: Headers,
      repoId: string,
      propertyId: string,
      categoryId: string,
    ): Promise<string[] | undefined> {
      const path = repoPath(repoId, `/validvalues/p/${segment(propertyId)}`);
      const response = await send(headers, "POST", path, { type: 1, objectDefinitionId: categoryId });
      if (response.status === 400) {
        const { errorCode, reason } = z
          .object({ errorCode: z.number().optional(), reason: z.string().optional() })
          .parse(await response.json());
        if (errorCode === noValueList) return undefined;
        throw new DmsNotFoundError(reason ?? `Property ${propertyId} is not part of category ${categoryId}`);
      }
      const { values } = z
        .object({ values: z.array(z.object({ value: z.string() })) })
        .parse(await (await ok(response, path)).json());
      return values.map(({ value }) => value);
    },

    async create(
      headers: Headers,
      repoId: string,
      {
        renderId,
        fileName,
        pdf,
        categoryId,
        properties,
        parentId,
        onReceipt,
      }: {
        renderId: string;
        fileName: string;
        pdf: ArrayBuffer;
        categoryId: string;
        properties: Record<string, string[]>;
        parentId?: string;
        onReceipt?: (stored: DvelopStoreResult) => Promise<void>;
      },
    ): Promise<DvelopStoreResult> {
      const contentLocationUri = await upload(headers, repoId, pdf);
      const path = repoPath(repoId, "/o2m");
      // WHY: without parentId the target category wins over a folder's default category; the link follows separately
      const body = {
        filename: fileName,
        sourceId: sourceId(repoId),
        sourceCategory: categoryId,
        contentLocationUri,
        sourceProperties: { properties: sourceProperties(properties), uniqueTag: renderId },
      };
      const response = await write(headers, "POST", path, body);
      let objectId: string;
      try {
        const location = response.headers.get("Location") ?? "";
        const objectPath = `${path}/`;
        objectId = segment(new URL(trustedPath(location, objectPath), origin).pathname.slice(objectPath.length));
      } catch (error) {
        throw new DvelopWriteUncertainError(error);
      }
      const receipt = await writeReceipt(response, { objectId, href: detailsHref(repoId, objectId) }, onReceipt);
      const [current] = await versions(headers, repoId, objectId);
      const stored = { ...receipt, versionId: current?.id };
      if (!parentId) return stored;
      try {
        await linkToFolder(headers, repoId, parentId, objectId);
        return { ...stored, linked: true };
      } catch (error) {
        if (error instanceof DmsSessionExpiredError) throw error;
        return { ...stored, linked: false, linkError: error instanceof Error ? error.message : String(error) };
      }
    },

    async update(
      headers: Headers,
      repoId: string,
      objectId: string,
      {
        fileName,
        pdf,
        properties,
        expectedVersion,
        alterationText,
        onReceipt,
      }: {
        fileName: string;
        pdf: ArrayBuffer;
        properties: Record<string, string[]>;
        expectedVersion: string;
        alterationText?: string;
        onReceipt?: (stored: DvelopStoreResult) => Promise<void>;
      },
    ): Promise<DvelopStoreResult> {
      const path = repoPath(repoId, `/o2m/${segment(objectId)}`);
      if (activeVersionUpdates.has(path)) throw new DmsConflictError(`d.velop object ${objectId} is being updated`);
      activeVersionUpdates.add(path);
      try {
        const contentLocationUri = await upload(headers, repoId, pdf);
        const body = {
          filename: fileName,
          sourceId: sourceId(repoId),
          contentLocationUri,
          sourceProperties: { properties: sourceProperties(properties) },
          ...(alterationText && { alterationText }),
        };
        // UPSTREAM: DMSApp does not offer an atomic revision condition
        const [current] = await versions(headers, repoId, objectId);
        if (current?.id !== expectedVersion) {
          throw new DmsConflictError(`d.velop object ${objectId} is at version ${current?.id}, not ${expectedVersion}`);
        }
        const response = await write(headers, "PUT", path, body);
        const receipt = await writeReceipt(response, { objectId, href: detailsHref(repoId, objectId) }, onReceipt);
        const [stored] = await versions(headers, repoId, objectId);
        return { ...receipt, versionId: stored?.id };
      } finally {
        activeVersionUpdates.delete(path);
      }
    },

    async registerExtension(headers: Headers, extension: DvelopExtension, previousLocation?: string): Promise<string> {
      if (previousLocation) {
        const previous = trustedExtensionUrl(previousLocation);
        const path = `${previous.pathname}${previous.search}`;
        try {
          await ok(
            await request(headers, path, { method: "DELETE", signal: AbortSignal.timeout(writeTimeoutMs) }),
            path,
          );
        } catch (error) {
          if (!(error instanceof DmsNotFoundError)) throw error;
        }
      }
      const response = await ok(
        await send(headers, "POST", extensionsPath, extension, "application/json", AbortSignal.timeout(writeTimeoutMs)),
        extensionsPath,
      );
      const location = response.headers.get("Location");
      if (!location) throw new Error("d.velop extension registration returned no Location");
      return trustedExtensionUrl(location).href;
    },

    async extensions(headers: Headers): Promise<string[] | undefined> {
      const response = await ok(
        await request(headers, extensionsPath, { headers: { Accept: "text/html, application/json" } }),
        extensionsPath,
      );
      if (!response.headers.get("Content-Type")?.includes("json")) return undefined;
      const { extensions } = z
        .object({ extensions: z.array(z.object({ id: z.string() })) })
        .parse(await response.json());
      return extensions.map(({ id }) => id);
    },
  };
}

export type DvelopAdapter = ReturnType<typeof createDvelopAdapter>;
