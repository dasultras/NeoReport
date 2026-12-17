import { open, unlink } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { findSchemaDefinition, retrieveSchema, type RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";

const formatExamples = new Map([
  ["date", "2025-01-15"],
  ["date-time", "2025-01-15T12:00:00Z"],
  ["time", "12:00:00Z"],
  ["email", "sample@example.com"],
  ["uri", "https://example.com"],
]);

// shortcut: samples cover common fields, extend when a migrated schema needs more constraints
function samplePayload(root: RJSFSchema, validator: ReturnType<typeof customizeValidator>): unknown {
  let remaining = 100_000;

  function sample(schema: RJSFSchema | boolean): unknown {
    remaining -= Math.max(1, typeof schema === "boolean" ? 0 : (schema.minLength ?? 0));
    if (remaining < 0) throw new Error("Example exceeds the generation budget");
    if (typeof schema === "boolean") return null;
    if (schema.$ref) return sample(findSchemaDefinition(schema.$ref, root));
    if (schema.const !== undefined) return schema.const;
    if (schema.enum?.length) return schema.enum[0];
    for (const option of schema.oneOf ?? []) {
      if (typeof option === "object" && option.const !== undefined) return option.const;
    }

    const type = Array.isArray(schema.type) ? (schema.type.find((value) => value !== "null") ?? "null") : schema.type;
    switch (type ?? (schema.properties ? "object" : "string")) {
      case "object": {
        const triggers = new Map(
          schema.allOf?.flatMap((rule) =>
            typeof rule === "object" && typeof rule.if === "object" ? Object.entries(rule.if.properties ?? {}) : [],
          ),
        );
        const payload = Object.fromEntries(
          Object.entries(schema.properties ?? {})
            .filter(([, property]) => property !== false)
            .map(([key, property]) => {
              const trigger = triggers.get(key);
              return [
                key,
                typeof trigger === "object" && trigger.const !== undefined ? trigger.const : sample(property),
              ];
            }),
        );
        if (!schema.allOf?.length) return payload;
        const visible = retrieveSchema(validator, schema, root, payload).properties;
        return {
          ...payload,
          ...Object.fromEntries(
            Object.entries(visible ?? {})
              .filter(([key, property]) => !Object.hasOwn(payload, key) && property !== false)
              .map(([key, property]) => [key, sample(property)]),
          ),
        };
      }
      case "array": {
        const length = Math.min(schema.maxItems ?? Infinity, Math.max(schema.minItems ?? 0, 1));
        if (length > remaining) throw new Error("Example exceeds the generation budget");
        const items = schema.items;
        if (Array.isArray(items)) return items.slice(0, length).map(sample);
        return Array.from({ length }, () => sample(items ?? true));
      }
      case "integer":
        return Math.max(Math.ceil(schema.minimum ?? -Infinity), Math.min(Math.floor(schema.maximum ?? Infinity), 1));
      case "number":
        return Math.max(schema.minimum ?? -Infinity, Math.min(schema.maximum ?? Infinity, 1));
      case "boolean":
        return true;
      case "null":
        return null;
      case "string": {
        const formatted = formatExamples.get(schema.format ?? "");
        const candidates = (formatted ? [formatted] : ["Example", "123456", "AB1234"]).map((value) =>
          value.padEnd(schema.minLength ?? 0, "x").slice(0, schema.maxLength),
        );
        if (!schema.pattern) return candidates[0];
        const pattern = new RegExp(schema.pattern, "u");
        return candidates.find((candidate) => pattern.test(candidate)) ?? candidates[0];
      }
    }
  }

  return sample({ type: "object", ...root });
}

async function generateExample(dir: string): Promise<string> {
  const schemaFile = Bun.file(join(dir, "schema.json"));
  if (!(await schemaFile.exists())) throw new Error("Missing schema.json");
  const examplePath = join(dir, "example.json");
  const example = Bun.file(examplePath);

  let schema: RJSFSchema;
  try {
    schema = await schemaFile.json();
  } catch {
    throw new Error("Cannot read schema.json as JSON");
  }
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("Invalid schema.json");

  const validator = customizeValidator();
  const existing = await example.exists();
  const payload: unknown = existing
    ? await example.json().catch(() => {
        throw new Error("Cannot read existing example.json as JSON");
      })
    : samplePayload(schema, validator);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Expected an object example");
  const { errors } = validator.validateFormData(payload, schema);
  if (errors.length) {
    const paths = [...new Set(errors.map(({ property }) => property || "<root>"))];
    throw new Error(
      `${existing ? "Existing example" : "Generated payload"} fails schema validation at ${paths.join(", ")}`,
    );
  }
  if (existing) return "Kept existing example.json";

  const content = JSON.stringify(payload, null, 2) + "\n";
  const file = await open(examplePath, "wx");
  try {
    await file.writeFile(content);
  } catch (error) {
    await file.close();
    await unlink(examplePath);
    throw error;
  }
  await file.close();
  return "Wrote example.json";
}

async function main() {
  const [, , checkout, extra] = process.argv;
  if (!checkout || extra)
    throw new Error("Usage: bun --no-env-file scripts/xential/generate-examples.ts <templates-checkout>");

  const templatesDir = join(checkout, "templates");
  const dirs = new Set<string>();
  for await (const path of new Bun.Glob("**/{schema.json,main.typ}").scan(templatesDir)) {
    const dir = dirname(path).split(sep).join("/");
    if (dir !== ".") dirs.add(dir);
  }
  const entries = [...dirs].toSorted();
  if (!entries.length) throw new Error("No template directories found");

  for (const id of entries) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- Keep template processing bounded and output ordered.
      console.log(`${id}: ${await generateExample(join(templatesDir, id))}`);
    } catch (error) {
      console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
