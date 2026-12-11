import { createSchemaUtils } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { expect, test } from "bun:test";

const schema = {
  type: "object",
  properties: {
    kunde: {
      type: "object",
      properties: {
        name: { type: "string", title: "Firma oder Name", "x-renamed-from": "firma" },
        ort: { type: "string" },
      },
    },
    positionen: { type: "array", items: { $ref: "#/definitions/position" } },
    extras: { type: "object", additionalProperties: true, properties: {} },
  },
  definitions: {
    position: { type: "object", properties: { beschreibung: { type: "string", "x-renamed-from": "text" } } },
  },
} as const;

function migrate(payload: unknown) {
  return migratePayload(createSchemaUtils(customizeValidator(), schema), schema, payload);
}

test("renames fields declared with x-renamed-from, also inside $ref array items", () => {
  const { payload, migration } = migrate({
    kunde: { firma: "Hofmann Bau GmbH", ort: "Beispielstadt" },
    positionen: [{ text: "Wartung" }, { text: "Anfahrt" }],
  });

  expect(payload).toEqual({
    kunde: { name: "Hofmann Bau GmbH", ort: "Beispielstadt" },
    positionen: [{ beschreibung: "Wartung" }, { beschreibung: "Anfahrt" }],
  });
  expect([...migration.renamed]).toEqual([
    ["kunde.name", { title: "Firma oder Name", from: "kunde.firma" }],
    ["positionen.beschreibung", { title: "beschreibung", from: "positionen.text" }],
  ]);
  expect(migration.removed.size).toBe(0);
});

test("drops fields the schema no longer knows unless it allows additional properties", () => {
  const { payload, migration } = migrate({
    kunde: { name: "Neu", firma: "Alt", fax: "0123" },
    extras: { frei: 1 },
    veraltet: true,
  });

  expect(payload).toEqual({ kunde: { name: "Neu" }, extras: { frei: 1 } });
  expect([...migration.removed]).toEqual(["kunde.firma", "kunde.fax", "veraltet"]);
  expect(migration.renamed.size).toBe(0);
});

test("returns an empty payload for anything but an object", () => {
  expect(migrate(["kein", "Objekt"]).payload).toEqual({});
});
import { migratePayload } from "@neoreport/shared/migrate";
