import type { RJSFSchema, SchemaUtilsType } from "@rjsf/utils";

export type Migration = { renamed: Map<string, { title: string; from: string }>; removed: Set<string> };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function migratePayload(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  payload: unknown,
): { payload: Record<string, unknown>; migration: Migration } {
  const migration: Migration = { renamed: new Map(), removed: new Set() };
  const migrated = migrate(schemaUtils, schema, payload, [], migration);
  return { payload: isRecord(migrated) ? migrated : {}, migration };
}

function migrate(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  value: unknown,
  path: string[],
  migration: Migration,
): unknown {
  if (Array.isArray(value)) {
    const items = schemaUtils.retrieveSchema(schema, value).items;
    return isRecord(items) ? value.map((item) => migrate(schemaUtils, items, item, path, migration)) : value;
  }
  if (!isRecord(value)) return value;

  const result = { ...value };
  for (const [key, property] of Object.entries(schemaUtils.retrieveSchema(schema, result).properties ?? {})) {
    const from = isRecord(property) ? property["x-renamed-from"] : undefined;
    if (typeof from !== "string" || result[key] !== undefined || !(from in result)) continue;
    result[key] = result[from];
    delete result[from];
    const title = isRecord(property) && typeof property.title === "string" ? property.title : key;
    migration.renamed.set([...path, key].join("."), { title, from: [...path, from].join(".") });
  }

  const node = schemaUtils.retrieveSchema(schema, result);
  if (!node.properties) return result;
  for (const [key, child] of Object.entries(result)) {
    const property = node.properties[key];
    if (isRecord(property)) result[key] = migrate(schemaUtils, property, child, [...path, key], migration);
    else if (!node.additionalProperties) {
      delete result[key];
      migration.removed.add([...path, key].join("."));
    }
  }
  return result;
}
