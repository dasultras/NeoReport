import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

test("generates valid examples and reports per-template failures without overwriting files", async () => {
  const checkout = await mkdtemp(join(tmpdir(), "neoreport-examples-"));
  const template = (id: string, file: string) => join(checkout, "templates", id, file);
  const copiedId = "urn:neoreport:test:copied-schema";
  const schemas = {
    invalid: { type: "object", properties: { code: { type: "string", pattern: "^XYZ-[0-9]+$" } } },
    kept: { $id: copiedId, type: "object" },
    outdated: { $id: copiedId, type: "object", additionalProperties: false },
    "50/Hilfe zur Pflege/Gültig": {
      type: "object",
      additionalProperties: false,
      required: ["customer", "rows", "confirmed", "channel", "choice", "version", "optional"],
      definitions: {
        customer: {
          type: "object",
          required: ["name", "birthDate"],
          properties: {
            name: { type: "string", maxLength: 4, default: "Private default", examples: ["Private example"] },
            birthDate: { type: "string", format: "date" },
          },
        },
      },
      properties: {
        customer: { $ref: "#/definitions/customer" },
        rows: {
          type: "array",
          minItems: 2,
          items: {
            type: "object",
            required: ["price", "count"],
            properties: { price: { type: "number", minimum: 2.5 }, count: { type: "integer", maximum: 0 } },
          },
        },
        confirmed: { type: "boolean" },
        channel: { enum: ["A", "B"] },
        choice: { type: "string", oneOf: [{ const: "letter" }, { const: "invoice" }] },
        version: { const: 2 },
        optional: { type: ["null"] },
        reference: { type: "string", pattern: "^[A-Z]{2}[0-9A-Z+*.]{2,12}$" },
        website: { type: "string", format: "uri" },
      },
    },
  };
  try {
    await Promise.all([
      ...Object.entries(schemas).map(([id, schema]) => Bun.write(template(id, "schema.json"), JSON.stringify(schema))),
      Bun.write(template("malformed", "schema.json"), "{"),
      Bun.write(template("missing", "main.typ"), ""),
    ]);
    await Bun.write(template("kept", "example.json"), '{"manual":true}');
    await Bun.write(template("outdated", "example.json"), '{"manual":true}');

    const script = join(import.meta.dir, "generate-examples.ts");
    const first = await $`${process.execPath} --no-env-file ${script} ${checkout}`.nothrow().quiet();
    expect(first.exitCode).toBe(1);
    const nested = "50/Hilfe zur Pflege/Gültig";
    expect(first.text()).toContain(`${nested}: Wrote example.json`);
    expect(first.text()).toContain("kept: Kept existing example.json");
    expect(first.stderr.toString()).toContain("invalid: Generated payload fails schema validation at .code");
    expect(first.stderr.toString()).toContain("outdated: Existing example fails schema validation");
    expect(first.stderr.toString()).toContain("missing: Missing schema.json");
    expect(first.stderr.toString()).toContain("malformed: Cannot read schema.json as JSON");
    expect(await Bun.file(template("invalid", "example.json")).exists()).toBe(false);
    expect(await Bun.file(template("kept", "example.json")).text()).toBe('{"manual":true}');
    expect(await Bun.file(template("outdated", "example.json")).text()).toBe('{"manual":true}');
    const example = Bun.file(template(nested, "example.json"));
    expect(await example.json()).toEqual({
      customer: { name: "Exam", birthDate: "2025-01-15" },
      rows: [
        { price: 2.5, count: 0 },
        { price: 2.5, count: 0 },
      ],
      confirmed: true,
      channel: "A",
      choice: "letter",
      version: 2,
      optional: null,
      reference: "AB1234",
      website: "https://example.com",
    });

    const content = await example.text();
    await rm(template(nested, "example.json"));
    const second = await $`${process.execPath} --no-env-file ${script} ${checkout}`.nothrow().quiet();
    expect(second.exitCode).toBe(1);
    expect(await example.text()).toBe(content);
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
}, 30_000);
