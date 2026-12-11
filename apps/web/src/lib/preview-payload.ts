import { isRecord } from "@neoreport/shared/migrate";
import { findSchemaDefinition, type RJSFSchema, type SchemaUtilsType } from "@rjsf/utils";

// WHY: templates read required fields unguarded, so the preview borrows them from example.json until they are filled
export function withRequiredExamples(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  value: unknown,
  example: unknown,
): unknown {
  const node = schemaUtils.retrieveSchema(schema, value);
  if (node.type === "array") {
    const examples = Array.isArray(example) ? example : [];
    const items = Array.isArray(value) && value.length > 0 ? value : (node.minItems ?? 0) > 0 ? examples : value;
    const itemSchema = node.items;
    if (!Array.isArray(items) || !isRecord(itemSchema)) return items;
    return items.map((item, index) => {
      const itemExample = examples[index] ?? examples[0];
      return withRequiredExamples(schemaUtils, itemSchema, item ?? itemExample, itemExample);
    });
  }
  if (node.type !== "object" || (value !== undefined && !isRecord(value))) return value;
  const examples = isRecord(example) ? example : {};
  const result: Record<string, unknown> = { ...value };
  const fillRequired = (required: string[] = []) => {
    let filled = false;
    for (const key of required) {
      if (result[key] != null || examples[key] == null) continue;
      result[key] = examples[key];
      filled = true;
    }
    return filled;
  };
  const base = schema.$ref ? findSchemaDefinition(schema.$ref, schemaUtils.getRootSchema()) : schema;
  fillRequired(base.required);
  let active = schemaUtils.retrieveSchema(schema, result);
  while (fillRequired(active.required)) active = schemaUtils.retrieveSchema(schema, result);
  for (const [key, property] of Object.entries(active.properties ?? {})) {
    if (result[key] !== undefined && isRecord(property)) {
      result[key] = withRequiredExamples(schemaUtils, property, result[key], examples[key]);
    }
  }
  return result;
}
