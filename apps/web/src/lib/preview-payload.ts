import { isRecord } from "@neoreport/shared/migrate";
import { deepEquals, findSchemaDefinition, type RJSFSchema, type SchemaUtilsType } from "@rjsf/utils";

function pruneExamples(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  filled: unknown,
  input: unknown,
  replaceInParent: (candidate: unknown) => boolean,
): unknown {
  if (deepEquals(filled, input)) return filled;
  const active = schemaUtils.retrieveSchema(schema, filled);
  const replaceIfBranchIsStable = (candidate: unknown) =>
    deepEquals(active, schemaUtils.retrieveSchema(schema, candidate)) && replaceInParent(candidate);

  if (Array.isArray(filled)) {
    if (Array.isArray(input) && !input.length && !active.minItems && replaceIfBranchIsStable(input)) return input;
    if (!isRecord(active.items)) return filled;
    let result = filled;
    for (const [index, item] of filled.entries()) {
      pruneExamples(schemaUtils, active.items, item, Array.isArray(input) ? input[index] : undefined, (next) => {
        const candidate = result.with(index, next);
        if (!replaceIfBranchIsStable(candidate)) return false;
        result = candidate;
        return true;
      });
    }
    return result;
  }
  if (!isRecord(filled)) return filled;

  const original = isRecord(input) ? input : {};
  let result = filled;
  for (const [key, value] of Object.entries(filled)) {
    if (deepEquals(value, original[key])) continue;
    const replace = (next: unknown) => {
      const candidate = { ...result, [key]: next };
      if (next === undefined && !Object.hasOwn(original, key)) delete candidate[key];
      if (!replaceIfBranchIsStable(candidate)) return false;
      result = candidate;
      return true;
    };
    if (original[key] == null && !active.required?.includes(key) && replace(original[key])) continue;
    const property = active.properties?.[key];
    if (isRecord(property)) pruneExamples(schemaUtils, property, value, original[key], replace);
    else if (original[key] != null) replace(original[key]);
  }
  return result;
}

// WHY: templates read required fields unguarded, so the preview borrows them from example.json until they are filled
export function withRequiredExamples(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  value: unknown,
  example: unknown,
  focus: string[] = [],
): unknown {
  const node = schemaUtils.retrieveSchema(schema, value);
  if (node.type === "array") {
    const examples = Array.isArray(example) ? example : [];
    const items = Array.isArray(value) && value.length > 0 ? value : (node.minItems ?? 0) > 0 ? examples : value;
    const itemSchema = node.items;
    if (!Array.isArray(items) || !isRecord(itemSchema)) return items;
    return items.map((item, index) => {
      if (!item && itemSchema.type === "string" && !itemSchema.enum && !itemSchema.format) {
        return examples[index] ?? `‹${itemSchema.title ?? "Zeile"} ${index + 1}›`;
      }
      const itemExample = examples[index] ?? examples[0];
      return withRequiredExamples(
        schemaUtils,
        itemSchema,
        item ?? itemExample,
        itemExample,
        focus[0] === String(index) ? focus.slice(1) : undefined,
      );
    });
  }
  if (node.type !== "object" || (value !== undefined && !isRecord(value))) return value;
  const examples = isRecord(example) ? example : {};
  const input = value ?? {};
  const result = { ...input };
  const fillRequired = (required: string[] = []) => {
    for (const key of required) {
      if (result[key] != null || examples[key] == null) continue;
      result[key] = examples[key];
    }
  };
  const base = schema.$ref ? findSchemaDefinition(schema.$ref, schemaUtils.getRootSchema()) : schema;
  fillRequired(base.required);
  let active = schemaUtils.retrieveSchema(schema, result);
  let branchChanged = false;
  for (;;) {
    fillRequired(active.required);
    for (const [key, property] of Object.entries(active.properties ?? {})) {
      if (!isRecord(property)) continue;
      const focused = focus[0] === key;
      if (focused && focus.length === 1 && result[key] == null && property.type === "string") {
        const sample = examples[key];
        if (typeof sample === "string" && sample) result[key] = sample;
        else if (!property.format && !property.enum) result[key] = `‹${property.title ?? key}›`;
      }
      if (result[key] !== undefined) {
        result[key] = withRequiredExamples(
          schemaUtils,
          property,
          result[key],
          examples[key],
          focused ? focus.slice(1) : undefined,
        );
      }
    }
    const resolved = schemaUtils.retrieveSchema(schema, result);
    if (deepEquals(active, resolved)) break;
    active = resolved;
    branchChanged = true;
  }
  // WHY: removing an example selector can undo the branch it activated.
  return branchChanged ? pruneExamples(schemaUtils, schema, result, input, () => true) : result;
}
