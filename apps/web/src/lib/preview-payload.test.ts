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
