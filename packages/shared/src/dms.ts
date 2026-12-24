type Scalar = string | number | boolean;
export type DmsValue = Scalar | Scalar[];
export type DmsProperties = Record<string, DmsValue>;
export type DmsPropertySpec = string | { read?: string; write?: string };

type DmsTemplate = { templateRepoId: string; templateId: string };

export type DmsContext = {
  objectId: string;
  versionId?: string;
  href?: string;
  properties: DmsProperties;
  template?: DmsTemplate;
  name?: string;
  isFolder?: boolean;
  canWrite?: boolean;
};

export type DmsStoreRequest = DmsTemplate & {
  schema: object;
  // INVARIANT: the render row id, which the adapter stores as DMS duplicate tag (uniqueTag)
  renderId: string;
  target: "create" | "version";
  fileName: string;
  pdf: ArrayBuffer;
  properties: DmsProperties;
  repositoryId?: string;
  parentId?: string;
  objectId?: string;
  expectedVersion?: string;
};

export type DmsStoreResult = {
  objectId: string;
  fileName?: string;
  versionId?: string;
  href?: string;
  linked?: boolean;
  linkError?: string;
};

export class DmsPermissionError extends Error {}
export class DmsUploadUnknownError extends Error {}
export class DmsTaskFailedError extends Error {}

export class DmsPartialWriteError extends Error {
  constructor(
    readonly stored: DmsStoreResult,
    message: string,
    cause: unknown,
  ) {
    super(message, { cause });
  }
}

export class DmsConflictError extends Error {}
export class DmsNotFoundError extends Error {}

export class DmsSessionExpiredError extends Error {
  constructor(readonly loginUrl: string) {
    super("The DMS session expired");
  }
}

export class DmsValidationError extends Error {
  constructor(readonly fields: { property: string; message: string }[]) {
    super(fields.map(({ property, message }) => `${property}: ${message}`).join("; "));
  }
}

export interface DmsAdapter {
  readonly name: string;
  getContext(headers: Headers, objectId: string, repositoryId?: string): Promise<DmsContext>;
  getDocumentPdf(
    headers: Headers,
    objectId: string,
    options: { repositoryId?: string; versionId?: string },
  ): Promise<ArrayBuffer>;
  store(
    headers: Headers,
    request: DmsStoreRequest,
    accepted?: (taskId: string) => Promise<void>,
  ): Promise<DmsStoreResult>;
  getReceipt(headers: Headers, objectId: string): Promise<DmsStoreResult>;
  taskResult?(taskId: string): Promise<DmsStoreResult | undefined>;
  waitForDocument?(taskId: string): Promise<DmsStoreResult>;
  findByUniqueTag(headers: Headers, renderId: string, repositoryId?: string): Promise<DmsStoreResult | undefined>;
}

type SchemaNode = Record<string, unknown>;
export type DmsMapping = { path: string[]; node: SchemaNode; read?: string; write?: string; internal: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is Scalar {
  return (
    typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))
  );
}

export function isDmsValue(value: unknown): value is DmsValue {
  return isScalar(value) || (Array.isArray(value) && value.every(isScalar));
}

function directions(spec: unknown): { read?: string; write?: string } {
  if (typeof spec === "string") return { read: spec, write: spec };
  if (!isRecord(spec)) return {};
  return {
    read: typeof spec.read === "string" ? spec.read : undefined,
    write: typeof spec.write === "string" ? spec.write : undefined,
  };
}

function resolvePointer(root: SchemaNode, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))
    .reduce<unknown>((node, token) => (isRecord(node) ? node[token] : undefined), root);
}

function mappings(
  node: SchemaNode,
  root: SchemaNode,
  path: string[],
  refs: ReadonlySet<string>,
  parentInternal: boolean,
): DmsMapping[] {
  const { $ref, ...siblings } = node;
  if (typeof $ref === "string") {
    const target = refs.has($ref) ? undefined : resolvePointer(root, $ref);
    return isRecord(target)
      ? mappings({ ...target, ...siblings }, root, path, new Set(refs).add($ref), parentInternal)
      : [];
  }
  const internal = parentInternal || node["x-internal"] === true;
  const own =
    path.length > 0 && "x-dms-property" in node
      ? [{ path, node, internal, ...directions(node["x-dms-property"]) }]
      : [];
  const properties = isRecord(node.properties) ? Object.entries(node.properties) : [];
  return [
    ...own,
    ...properties.flatMap(([key, child]) =>
      isRecord(child) ? mappings(child, root, [...path, key], refs, internal) : [],
    ),
  ];
}

export function schemaMappings(schema: object): DmsMapping[] {
  return isRecord(schema) ? mappings(schema, schema, [], new Set(), false) : [];
}

export function extractDmsProperties(schema: object, payload: unknown): DmsProperties {
  const properties: DmsProperties = {};
  for (const { path, write } of schemaMappings(schema)) {
    const value = path.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), payload);
    if (write && isDmsValue(value)) properties[write] = value;
  }
  return properties;
}

function coerceScalar(value: unknown, node: SchemaNode): Scalar | undefined {
  switch (node.type) {
    case "string":
      if (typeof value === "string") {
        return node.format === "date" && /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : value;
      }
      return typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
    case "number":
    case "integer": {
      const number =
        typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
      return Number.isFinite(number) && (node.type === "number" || Number.isInteger(number)) ? number : undefined;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      return value === "true" ? true : value === "false" ? false : undefined;
    default:
      return isScalar(value) ? value : undefined;
  }
}

function coerce(value: unknown, node: SchemaNode): DmsValue | undefined {
  if (node.type === "array") {
    const items = isRecord(node.items) ? node.items : {};
    const list = (Array.isArray(value) ? value : [value]).flatMap((item) => coerceScalar(item, items) ?? []);
    return list.length > 0 ? list : undefined;
  }
  const scalar = coerceScalar(value, node);
  return Array.isArray(node.enum) && !node.enum.includes(scalar) ? undefined : scalar;
}

export function prefillFromDms(
  schema: object,
  properties: Record<string, unknown>,
  { payload = {}, internalOnly = false }: { payload?: Record<string, unknown>; internalOnly?: boolean } = {},
): Record<string, unknown> {
  for (const { path, node, read, internal } of schemaMappings(schema)) {
    if (internalOnly && !internal) continue;
    const value = read === undefined ? undefined : coerce(properties[read], node);
    const key = path.at(-1);
    if (value === undefined || key === undefined) continue;
    const parent = path.slice(0, -1).reduce<Record<string, unknown>>((object, segment) => {
      const child = object[segment];
      if (isRecord(child)) return child;
      const created: Record<string, unknown> = {};
      object[segment] = created;
      return created;
    }, payload);
    parent[key] = value;
  }
  return payload;
}
