import { expect, test } from "bun:test";
import { createSchemaUtils, type RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { withRequiredExamples } from "./preview-payload";

test("fills only required examples for the active preview branch", () => {
  const schema: RJSFSchema = {
    type: "object",
    properties: { mode: { type: "string" } },
    required: ["mode"],
    allOf: [
      {
        if: { properties: { mode: { const: "custom" } }, required: ["mode"] },
        // oxlint-disable-next-line no-thenable -- Draft-07 uses then as a schema keyword.
        then: { properties: { note: { type: "string" } }, required: ["note"] },
        else: { properties: { reason: { type: "string" } }, required: ["reason"] },
      },
    ],
  };
  const schemaUtils = createSchemaUtils(customizeValidator(), schema);
  const example = { mode: "custom", note: "Example note", reason: "Example reason" };
  const preview = (value: unknown) => withRequiredExamples(schemaUtils, schema, value, example);
  const value = { mode: "custom" };

  expect(preview(value)).toEqual({ mode: "custom", note: "Example note" });
  expect(value).toEqual({ mode: "custom" });
  expect(preview({ mode: "custom", note: "Entered note" })).toEqual({ mode: "custom", note: "Entered note" });
  expect(preview({ mode: "standard" })).toEqual({ mode: "standard", reason: "Example reason" });
  expect(preview({})).toEqual({ mode: "custom", note: "Example note" });
});

test("fills a branch activated by a nested example", () => {
  const schema: RJSFSchema = {
    type: "object",
    properties: {
      contact: { type: "object", properties: { mode: { type: "string" } }, required: ["mode"] },
    },
    required: ["contact"],
    allOf: [
      {
        if: { properties: { contact: { properties: { mode: { const: "postal" } }, required: ["mode"] } } },
        // oxlint-disable-next-line no-thenable -- Draft-07 uses then as a schema keyword.
        then: { properties: { notice: { type: "string" } }, required: ["notice"] },
      },
    ],
  };
  const schemaUtils = createSchemaUtils(customizeValidator(), schema);
  const example = { contact: { mode: "postal" }, notice: "Example notice" };

  expect(withRequiredExamples(schemaUtils, schema, { contact: {} }, example)).toEqual(example);
});

test("keeps the selector and drops examples from the previous branch", () => {
  const schema: RJSFSchema = {
    type: "object",
    properties: { mode: { type: "string" }, priority: { type: "boolean" }, details: { type: "object" } },
    allOf: [
      {
        if: { properties: { mode: { const: "custom" }, priority: { const: true } }, required: ["mode", "priority"] },
        // oxlint-disable-next-line no-thenable -- Draft-07 uses then as a schema keyword.
        then: { properties: { note: { type: "string" } }, required: ["note"], not: { required: ["reason"] } },
        else: {
          properties: {
            reason: { type: "string" },
            details: { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
          },
          required: ["mode", "reason"],
        },
      },
    ],
  };
  const validator = customizeValidator();
  const schemaUtils = createSchemaUtils(validator, schema);
  const example = {
    mode: "custom",
    priority: false,
    note: "Example note",
    reason: "Example reason",
    details: { code: "X" },
  };
  const input = { priority: true, details: {} };

  const preview = withRequiredExamples(schemaUtils, schema, input, example);
  expect(preview).toEqual({ mode: "custom", priority: true, note: "Example note", details: {} });
  expect(validator.validateFormData(preview, schema).errors).toEqual([]);
  expect(input).toEqual({ priority: true, details: {} });
});

test("keeps a nested selector while dropping an inactive sibling example", () => {
  const schema: RJSFSchema = {
    type: "object",
    properties: { priority: { type: "boolean" }, contact: { type: "object" } },
    allOf: [
      {
        if: {
          properties: {
            priority: { const: true },
            contact: { properties: { mode: { const: "postal" } }, required: ["mode"] },
          },
          required: ["priority", "contact"],
        },
        // oxlint-disable-next-line no-thenable -- Draft-07 uses then as a schema keyword.
        then: {
          properties: { contact: { not: { required: ["reason"] } }, notice: { type: "string" } },
          required: ["notice"],
        },
        else: {
          properties: {
            contact: {
              properties: { mode: { type: "string" }, reason: { type: "string" } },
              required: ["mode", "reason"],
            },
          },
        },
      },
    ],
  };
  const schemaUtils = createSchemaUtils(customizeValidator(), schema);
  const example = { priority: false, contact: { mode: "postal", reason: "Example reason" }, notice: "Example notice" };

  expect(withRequiredExamples(schemaUtils, schema, { priority: true, contact: {} }, example)).toEqual({
    priority: true,
    contact: { mode: "postal" },
    notice: "Example notice",
  });
});

test("previews only the focused empty optional text field without changing form values", () => {
  const schema: RJSFSchema = {
    type: "object",
    properties: {
      customer: {
        type: "object",
        properties: { note: { type: "string" }, country: { type: "string", title: "Land" } },
      },
    },
  };
  const utils = createSchemaUtils(customizeValidator(), schema);
  const input = { customer: {} };
  const example = { customer: { note: "Buchhaltung" } };
  expect(withRequiredExamples(utils, schema, input, example, ["customer", "note"])).toEqual(example);
  expect(withRequiredExamples(utils, schema, input, example, ["customer", "country"])).toEqual({
    customer: { country: "‹Land›" },
  });
  const entered = { customer: { note: "Versand" } };
  expect(withRequiredExamples(utils, schema, entered, example, ["customer", "note"])).toEqual(entered);
  expect(withRequiredExamples(utils, schema, input, example)).toEqual({ customer: {} });
  expect(input).toEqual({ customer: {} });
});

test("gives each blank text line a distinct position in the preview", () => {
  const schema: RJSFSchema = { type: "array", items: { type: "string", title: "Adresszeile" } };
  const utils = createSchemaUtils(customizeValidator(), schema);
  const input = ["Musterfirma", "", ""];
  expect(withRequiredExamples(utils, schema, input, ["A", "B"])).toEqual(["Musterfirma", "B", "‹Adresszeile 3›"]);
  expect(input).toEqual(["Musterfirma", "", ""]);
});
