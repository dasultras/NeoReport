import { expect, test } from "bun:test";
import type { RJSFSchema } from "@rjsf/utils";
import { fieldPath, parseAmount, transformErrors, validator } from "./rjsf";

const vatId = (examples?: string[]): RJSFSchema => ({
  type: "object",
  properties: {
    kunde: {
      type: "object",
      properties: { ust_id: { type: "string", title: "USt-IdNr.", pattern: "^[A-Z]{2}[0-9A-Z]{2,12}$", examples } },
    },
  },
});

function messageFor(schema: RJSFSchema) {
  return validator.validateFormData({ kunde: { ust_id: "x" } }, schema, undefined, (errors) =>
    transformErrors(errors, schema),
  ).errors[0]?.message;
}

test("explains pattern errors with the first example, never with the regex", () => {
  expect(messageFor(vatId(["DE123456789"]))).toBe("Gib eine gültige USt-IdNr. ein, z. B. DE123456789.");
  expect(messageFor(vatId())).toBe("Prüf das Format dieser Angabe.");
});

test("uses the same field paths for missing top-level and nested values", () => {
  const schema: RJSFSchema = {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string" },
      job: { type: "object", required: ["title"], properties: { title: { type: "string" } } },
    },
  };
  const { errors } = validator.validateFormData({ job: {} }, schema, undefined, (raw) => transformErrors(raw, schema));
  expect(errors.map(fieldPath)).toEqual(["name", "job.title"]);
});

test("distinguishes decimal dots from German thousands separators", () => {
  expect(parseAmount("12.34")).toBe(12.34);
  expect(parseAmount("12.3")).toBe(12.3);
  expect(parseAmount("1.234")).toBe(1234);
  expect(parseAmount("1.234.567,89")).toBe(1234567.89);
  expect(parseAmount(" 1234,56 ")).toBe(1234.56);
});

test("leaves malformed amounts to form validation", () => {
  for (const text of ["12.", "12.34,56", "1234.567", "1.234.56", "1..234", "1,234", ".12"]) {
    expect(parseAmount(text)).toBeUndefined();
  }
});
