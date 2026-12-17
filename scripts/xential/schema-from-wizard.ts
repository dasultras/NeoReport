import { lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_ID_SEPARATOR, type RJSFSchema } from "@rjsf/utils";

const elementWidgets = {
  screen: undefined,
  component: undefined,
  textinput: undefined,
  dateselection: "popup",
  selection: "radiobuttons",
  option: undefined,
  ad_selection: undefined,
  ad_option: undefined,
} as const;

type Element = {
  id: string;
  runtimeId: string;
  name: string;
  type: keyof typeof elementWidgets;
  children: string[];
  required: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function isElementType(value: unknown): value is Element["type"] {
  return typeof value === "string" && Object.hasOwn(elementWidgets, value);
}

function parseElement(raw: unknown): Element {
  if (!isRecord(raw)) throw new Error("Invalid wizard element");
  const { id, runtimeId, name, type, childDesignRuntimeIds: children, selectiontype, widget, inputrequired } = raw;
  if (!isNonblankString(id) || !isNonblankString(runtimeId) || !isNonblankString(name)) {
    throw new Error("Wizard elements require id, runtimeId and name");
  }
  if (!isElementType(type)) {
    throw new Error("Unsupported wizard element type");
  }
  if (!Array.isArray(children) || !children.every(isNonblankString)) {
    throw new Error("Invalid child runtime IDs");
  }
  if ((type === "textinput" || type === "dateselection" || type === "ad_option") && children.length) {
    throw new Error("Text inputs, date selections and alternate output options must be leaves");
  }
  for (const rule of ["visibility", "mask", "multiplicity", "valuesource"]) {
    if (hasValue(raw[rule])) throw new Error(`Unsupported wizard rule: ${rule}`);
  }
  if (type === "selection" ? selectiontype !== "single" : hasValue(selectiontype)) {
    throw new Error("Unsupported selection type");
  }
  if ((type === "dateselection" || hasValue(widget)) && widget !== elementWidgets[type]) {
    throw new Error("Unsupported wizard widget");
  }
  const required = inputrequired === true || inputrequired === "true";
  if (!required && hasValue(inputrequired) && inputrequired !== false && inputrequired !== "false") {
    throw new Error("Invalid inputrequired flag");
  }
  if (required && type !== "textinput" && type !== "dateselection" && type !== "selection") {
    throw new Error("inputrequired is only supported on fields");
  }
  return { id, runtimeId, name, type, children, required };
}

function addProperty(
  properties: Map<string, RJSFSchema>,
  name: string,
  schema: RJSFSchema,
  scope?: Set<string>,
): string {
  const key = name.replaceAll(".", "_");
  if (["__proto__", "constructor", "prototype"].includes(key) || /^(0|[1-9]\d*)$/.test(key)) {
    throw new Error("Unsupported schema property name");
  }
  if ((scope ?? properties).has(key)) throw new Error("Duplicate schema property name");
  scope?.add(key);
  properties.set(key, schema);
  return key;
}

function objectSchema(properties: Map<string, RJSFSchema>, required: string[], closed = true): RJSFSchema {
  return {
    type: "object",
    ...(closed ? { additionalProperties: false } : {}),
    properties: Object.fromEntries(properties),
    ...(required.length ? { required } : {}),
  };
}

function screenSchema(raw: unknown): [string, RJSFSchema] {
  if (!isRecord(raw) || raw.enabled !== true || !Array.isArray(raw.elements)) {
    throw new Error("Expected an enabled wizard screen with elements");
  }
  const elements = new Map<string, Element>();
  for (const input of raw.elements) {
    const element = parseElement(input);
    if (elements.has(element.runtimeId)) throw new Error("Duplicate wizard runtime ID");
    elements.set(element.runtimeId, element);
  }
  const [screen, extraScreen] = [...elements.values()].filter(({ type }) => type === "screen");
  if (!screen || extraScreen) throw new Error("Expected exactly one screen root");
  elements.delete(screen.runtimeId);
  const formIds = new Map<string, ReadonlyMap<string, string>[]>();

  function takeChild(id: string): Element {
    const child = elements.get(id);
    if (!child) throw new Error("Missing or repeated child runtime ID");
    elements.delete(id);
    return child;
  }

  function alternateOutput(field: Element) {
    const options = field.children.map((id) => {
      const option = takeChild(id);
      if (option.type !== "ad_option") throw new Error("Expected an alternate output option");
      return { id: option.id, name: option.name };
    });
    return { id: field.id, name: field.name, options };
  }

  function fieldsSchema(
    ids: string[],
    path: string[],
    selections: ReadonlyMap<string, string>,
    branchScope?: Set<string>,
  ): RJSFSchema {
    const properties = new Map<string, RJSFSchema>();
    const required: string[] = [];
    const conditions: RJSFSchema[] = [];
    const outputs: ReturnType<typeof alternateOutput>[] = [];
    const scope = branchScope ?? new Set<string>();
    for (const id of ids) {
      const field = takeChild(id);
      if (field.type === "ad_selection") {
        outputs.push(alternateOutput(field));
        continue;
      }

      const schema: RJSFSchema = { type: "string", title: field.name, "x-xential-id": field.id };
      const key = addProperty(properties, field.name, schema, scope);
      const fieldPath = [...path, key];
      const formId = fieldPath.join(DEFAULT_ID_SEPARATOR);
      const previous = formIds.get(formId) ?? [];
      if (
        previous.some((branch) =>
          [...selections].every(([selection, option]) => (branch.get(selection) ?? option) === option),
        )
      ) {
        throw new Error(`Duplicate form ID: ${formId}`);
      }
      previous.push(selections);
      formIds.set(formId, previous);
      if (field.type === "component") {
        Object.assign(schema, fieldsSchema(field.children, fieldPath, selections));
      } else if (field.type === "selection") {
        const optionIds = new Set<string>();
        const selectionOutputs: ReturnType<typeof alternateOutput>[] = [];
        schema.oneOf = field.children.flatMap((optionId) => {
          const option = takeChild(optionId);
          if (option.type === "ad_selection") {
            selectionOutputs.push(alternateOutput(option));
            return [];
          }
          if (option.type !== "option") throw new Error("Expected an option under single selection");
          if (optionIds.has(option.id)) throw new Error("Duplicate selection option ID");
          optionIds.add(option.id);
          if (option.children.length) {
            if (branchScope) throw new Error("Nested option branches on the same object are unsupported");
            conditions.push({
              if: { properties: { [key]: { const: option.id } }, required: [key] },
              // oxlint-disable-next-line no-thenable -- Draft-07 uses then as a schema keyword.
              then: fieldsSchema(option.children, path, new Map([...selections, [field.runtimeId, option.id]]), scope),
            });
          }
          return [{ const: option.id, title: option.name }];
        });
        if (!schema.oneOf.length) throw new Error("Single selection requires options");
        if (selectionOutputs.length) schema["x-xential-alternatives"] = selectionOutputs;
      } else if (field.type === "dateselection") {
        schema.format = "date";
      } else if (field.type === "textinput") {
        if (field.required) schema.minLength = 1;
      } else {
        throw new Error("Expected a wizard input or component");
      }
      if (field.required || schema.required?.length) required.push(key);
    }
    const schema = objectSchema(properties, required, !branchScope && !conditions.length);
    if (conditions.length) {
      schema.allOf = conditions;
      schema.propertyNames = { enum: [...scope] };
    }
    if (outputs.length) schema["x-xential-alternatives"] = outputs;
    return schema;
  }

  const schema = fieldsSchema(screen.children, [], new Map());
  if (elements.size) throw new Error("Wizard screen has unreachable elements");
  return [screen.name, { title: screen.name, "x-xential-id": screen.id, ...schema }];
}

export function schemaFromWizard(capture: unknown): { templateId: string; schema: RJSFSchema } {
  if (
    !isRecord(capture) ||
    typeof capture.templateId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(capture.templateId) ||
    !Array.isArray(capture.screens) ||
    !capture.screens.length
  ) {
    throw new Error("Expected a captured wizard with a template UUID and screens");
  }
  const pages = new Map<string, RJSFSchema>();
  const required: string[] = [];
  for (const input of capture.screens) {
    const [page, schema] = screenSchema(input);
    const key = addProperty(pages, page, schema);
    if (schema.required?.length) required.push(key);
  }
  return {
    templateId: capture.templateId,
    schema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      "x-template-id": capture.templateId,
      ...objectSchema(pages, required),
    },
  };
}

async function ensureDirectory(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw new Error("Template destination must be a directory");
}

async function main(): Promise<void> {
  const [, , capturePath, checkout, extra] = process.argv;
  if (!capturePath || !checkout || extra !== undefined) {
    throw new Error(
      "Usage: bun --no-env-file scripts/xential/schema-from-wizard.ts <captured-wizard.json> <templates-checkout>",
    );
  }

  let capture: unknown;
  try {
    capture = await Bun.file(capturePath).json();
  } catch {
    throw new Error("Cannot read captured wizard as JSON");
  }
  const { templateId, schema } = schemaFromWizard(capture);

  const templates = join(await realpath(checkout), "templates");
  await ensureDirectory(templates);
  const dir = join(templates, templateId);
  await ensureDirectory(dir);
  const path = join(dir, "schema.json");
  const file = await open(path, "wx").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") throw new Error("schema.json already exists");
    throw error;
  });
  try {
    await file.writeFile(JSON.stringify(schema, null, 2) + "\n");
  } catch (error) {
    await file.close();
    await unlink(path);
    throw error;
  }
  await file.close();
  console.log("Wrote schema.json");
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
