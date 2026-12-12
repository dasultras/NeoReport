import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retrieveSchema, type RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { $ } from "bun";
import { schemaFromWizard } from "./schema-from-wizard";

const templateId = "11111111-2222-4333-8444-555555555555";

function element(id: string, name: string, type: string, children: { runtimeId: string }[] = []) {
  return {
    id,
    runtimeId: `runtime-${id}`,
    name,
    type,
    childDesignRuntimeIds: children.map(({ runtimeId }) => runtimeId),
  };
}

function wizard() {
  const mail = element("mail", "Mail", "option");
  const pickup = element("pickup", "Pickup", "option");
  const digital = element("digital", "Digital", "option");
  const delivery = {
    ...element("delivery", "Delivery", "selection", [mail, pickup, digital]),
    selectiontype: "single",
    widget: "radiobuttons",
    inputrequired: "true",
  };
  const name = { ...element("name", "Name", "textinput"), inputrequired: true, mask: "" };
  const note = { ...element("note", "Note", "textinput"), inputrequired: "false" };
  return {
    templateId,
    screens: [
      {
        enabled: true,
        elements: [digital, delivery, element("choose", "Choose", "screen", [delivery]), pickup, mail],
      },
      {
        enabled: true,
        elements: [note, element("details", "Details", "screen", [name, note]), name],
      },
    ],
  };
}

function changedElement(id: string, changes: Record<string, unknown>) {
  const capture = wizard();
  return {
    ...capture,
    screens: capture.screens.map((screen) => ({
      ...screen,
      elements: screen.elements.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry)),
    })),
  };
}

test("writes a schema in wizard order and preserves it on a second run", async () => {
  const checkout = await mkdtemp(join(tmpdir(), "neoreport-wizard-"));
  try {
    const capture = join(checkout, "capture.json");
    await Bun.write(capture, JSON.stringify(wizard()));
    const script = join(import.meta.dir, "schema-from-wizard.ts");
    const first = await $`${process.execPath} --no-env-file ${script} ${capture} ${checkout}`.nothrow().quiet();
    expect(first.stderr.toString()).toBe("");
    expect(first.exitCode).toBe(0);

    const output = Bun.file(join(checkout, "templates", templateId, "schema.json"));
    const content = await output.text();
    const schema = JSON.parse(content);
    expect(schema.$schema).toBe("http://json-schema.org/draft-07/schema#");
    expect(Object.keys(schema.properties)).toEqual(["Choose", "Details"]);
    expect(Object.keys(schema.properties.Details.properties)).toEqual(["Name", "Note"]);
    expect(schema.properties.Choose.properties.Delivery.oneOf).toEqual([
      { const: "mail", title: "Mail" },
      { const: "pickup", title: "Pickup" },
      { const: "digital", title: "Digital" },
    ]);

    const validator = customizeValidator();
    expect(
      validator.validateFormData({ Choose: { Delivery: "pickup" }, Details: { Name: "Example" } }, schema).errors,
    ).toEqual([]);
    const invalidFields = validator
      .validateFormData({ Choose: { Delivery: "Pickup" }, Details: { Name: "" } }, schema)
      .errors.map(({ property }) => property);
    expect(invalidFields).toContain(".Choose.Delivery");
    expect(invalidFields).toContain(".Details.Name");
    expect(validator.validateFormData({ Choose: { Delivery: "pickup" } }, schema).errors).toHaveLength(1);

    const second = await $`${process.execPath} --no-env-file ${script} ${capture} ${checkout}`.nothrow().quiet();
    expect(second.exitCode).toBe(1);
    expect(second.stderr.toString()).toContain("schema.json already exists");
    expect(await output.text()).toBe(content);
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
}, 30_000);

test("maps a popup date selection to a date without a time", () => {
  const { schema } = schemaFromWizard(
    changedElement("note", { type: "dateselection", widget: "popup", inputrequired: true }),
  );
  const details = schema.properties?.Details;
  expect(details).toMatchObject({
    properties: { Note: { type: "string", format: "date" } },
    required: ["Name", "Note"],
  });

  const validator = customizeValidator();
  const payload = { Choose: { Delivery: "pickup" }, Details: { Name: "Example", Note: "2025-01-15" } };
  expect(validator.validateFormData(payload, schema).errors).toEqual([]);
  payload.Details.Note = "2025-01-15T12:00:00Z";
  expect(validator.validateFormData(payload, schema).errors.map(({ property }) => property)).toContain(".Details.Note");
});

test("generates an example with component and conditional inputs, keeping alternate outputs in schema metadata", async () => {
  const date = { ...element("date", "Date", "dateselection"), widget: "popup" };
  const component = element("component", "Contact.Info", "component", [date]);
  const note = { ...element("note", "Note", "textinput"), inputrequired: true };
  const regular = element("regular", "Regular", "option");
  const custom = element("custom", "Custom", "option", [note]);
  const output = element("output", "Short", "ad_option");
  const alternate = element("alternate", "Output", "ad_selection", [output]);
  const mode = { ...element("mode", "Mode", "selection", [regular, custom, alternate]), selectiontype: "single" };
  const page = element("page", "Start.Page", "screen", [component, mode]);
  const { schema } = schemaFromWizard({
    templateId,
    screens: [{ enabled: true, elements: [page, component, date, mode, regular, custom, note, alternate, output] }],
  });
  const pageSchema = schema.properties?.Start_Page as RJSFSchema;
  expect(pageSchema["x-xential-id"]).toBe("page");
  expect(pageSchema.properties?.Mode).toMatchObject({
    "x-xential-id": "mode",
    "x-xential-alternatives": [{ id: "alternate", name: "Output", options: [{ id: "output", name: "Short" }] }],
  });
  const validator = customizeValidator();
  expect(retrieveSchema(validator, pageSchema, schema, { Mode: "regular" }).properties).not.toHaveProperty("Note");
  expect(retrieveSchema(validator, pageSchema, schema, { Mode: "custom" }).properties).toHaveProperty("Note");
  expect(validator.validateFormData({ Mode: "custom" }, pageSchema).errors.length).toBeGreaterThan(0);
  expect(validator.validateFormData({ Mode: "regular", Unknown: 1 }, pageSchema).errors.length).toBeGreaterThan(0);

  const checkout = await mkdtemp(join(tmpdir(), "neoreport-conditional-"));
  try {
    const dir = join(checkout, "templates", templateId);
    await Bun.write(join(dir, "schema.json"), JSON.stringify(schema));
    const script = join(import.meta.dir, "generate-examples.ts");
    await $`${process.execPath} --no-env-file ${script} ${checkout}`.quiet();
    expect(await Bun.file(join(dir, "example.json")).json()).toEqual({
      Start_Page: { Contact_Info: { Date: "2025-01-15" }, Mode: "custom", Note: "Example" },
    });
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
});

test("rejects colliding field keys and nested option branches on the same object", () => {
  const capture = wizard();
  const page = capture.screens[0]!;
  const pickup = page.elements.find(({ id }) => id === "pickup")!;
  const conflicting = element("conflicting", "Delivery", "textinput");
  pickup.childDesignRuntimeIds = [conflicting.runtimeId];
  page.elements.push(conflicting);
  expect(() => schemaFromWizard(capture)).toThrow("Duplicate schema property name");

  const note = element("note", "Note", "textinput");
  const innerOption = element("inner-option", "Custom", "option", [note]);
  const nested = { ...element("nested", "Nested", "selection", [innerOption]), selectiontype: "single" };
  pickup.childDesignRuntimeIds = [nested.runtimeId];
  page.elements.splice(-1, 1, nested, innerOption, note);
  expect(() => schemaFromWizard(capture)).toThrow("Nested option branches");
});

test("rejects duplicate form IDs only when both fields can appear together", () => {
  const capture = wizard();
  const page = capture.screens[0]!;
  const mail = page.elements.find(({ id }) => id === "mail")!;
  const pickup = page.elements.find(({ id }) => id === "pickup")!;
  const flat = element("flat", "Contact.City", "textinput");
  const nested = element("nested-city", "City", "textinput");
  const contact = element("contact", "Contact", "component", [nested]);
  mail.childDesignRuntimeIds = [flat.runtimeId];
  pickup.childDesignRuntimeIds = [contact.runtimeId];
  page.elements.push(flat, nested, contact);

  expect(() => schemaFromWizard(capture)).not.toThrow();

  mail.childDesignRuntimeIds.push(contact.runtimeId);
  pickup.childDesignRuntimeIds = [];
  expect(() => schemaFromWizard(capture)).toThrow("Duplicate form ID");
});

test.each([
  ["unknown field type", "name", { type: "calendar" }, "Unsupported wizard element type"],
  ["non-single selection", "delivery", { selectiontype: "multiple" }, "Unsupported selection type"],
  ["unknown widget", "delivery", { widget: "lookup" }, "Unsupported wizard widget"],
  ["unknown date widget", "note", { type: "dateselection", widget: "inline" }, "Unsupported wizard widget"],
  ["missing date widget", "note", { type: "dateselection" }, "Unsupported wizard widget"],
  [
    "date selection with children",
    "note",
    { type: "dateselection", widget: "popup", childDesignRuntimeIds: ["runtime-name"] },
    "must be leaves",
  ],
  ["visibility", "note", { visibility: false }, "Unsupported wizard rule: visibility"],
  ["mask", "note", { mask: "[0-9]" }, "Unsupported wizard rule: mask"],
  ["multiplicity", "note", { multiplicity: 2 }, "Unsupported wizard rule: multiplicity"],
  ["value source", "delivery", { valuesource: "dynamic" }, "Unsupported wizard rule: valuesource"],
  ["ambiguous required flag", "note", { inputrequired: 1 }, "Invalid inputrequired flag"],
  ["missing reference", "details", { childDesignRuntimeIds: ["missing"] }, "Missing or repeated child runtime ID"],
  [
    "repeated reference",
    "details",
    { childDesignRuntimeIds: ["runtime-name", "runtime-name"] },
    "Missing or repeated child runtime ID",
  ],
  [
    "unreachable element",
    "details",
    { childDesignRuntimeIds: ["runtime-name"] },
    "Wizard screen has unreachable elements",
  ],
  ["duplicate runtime ID", "note", { runtimeId: "runtime-name" }, "Duplicate wizard runtime ID"],
  ["duplicate page key", "details", { name: "Choose" }, "Duplicate schema property name"],
  ["duplicate field key", "note", { name: "Name" }, "Duplicate schema property name"],
  ["duplicate option ID", "digital", { id: "mail" }, "Duplicate selection option ID"],
] as const)("rejects %s", (_name, id, changes, message) => {
  expect(() => schemaFromWizard(changedElement(id, changes))).toThrow(message);
});

test("rejects disabled screens and unsafe template IDs", () => {
  const capture = wizard();
  expect(() => schemaFromWizard({ ...capture, templateId: "../other" })).toThrow("template UUID");
  capture.screens[0]!.enabled = false;
  expect(() => schemaFromWizard(capture)).toThrow("enabled wizard screen");
});
