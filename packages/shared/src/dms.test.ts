import { describe, expect, test } from "bun:test";
import { extractDmsProperties, prefillFromDms } from "./dms";

const invoice = {
  type: "object",
  properties: {
    kunde: {
      type: "object",
      properties: {
        name: { type: "string", "x-dms-property": "correspondent" },
        kundennummer: { type: "string", "x-dms-property": "Kundennummer" },
        ort: { type: "string" },
      },
    },
    rechnung: {
      type: "object",
      properties: {
        nummer: { type: "string", "x-dms-property": "title" },
        datum: { type: "string", format: "date", "x-dms-property": "created" },
        kostenstelle: { type: "string", "x-internal": true, "x-dms-property": "Kostenstelle" },
        bestellung: { type: "string", "x-dms-property": { write: "Bestellnummer" } },
        status: { type: "string", enum: ["offen", "bezahlt"], "x-dms-property": { read: "Status" } },
      },
    },
    konditionen: {
      type: "object",
      properties: {
        zahlungsziel_tage: { type: "integer", "x-dms-property": "Zahlungsziel" },
        skonto_prozent: { type: "number", "x-dms-property": "Skonto" },
        reverse_charge: { type: "boolean", "x-dms-property": "Reverse Charge" },
        hinweise: { type: "array", items: { type: "string" }, "x-dms-property": "Hinweise" },
      },
    },
    positionen: { type: "array", items: { type: "object" }, "x-dms-property": "Positionen" },
  },
};

describe("extractDmsProperties", () => {
  test("maps nested fields including x-internal ones to their write properties", () => {
    const payload = {
      kunde: { name: "Hofmann Bau GmbH", kundennummer: "K-10233", ort: "Beispielstadt" },
      rechnung: { nummer: "RE-1", datum: "2026-12-10", kostenstelle: "4711", bestellung: "PO-1", status: "offen" },
      konditionen: { zahlungsziel_tage: 14, skonto_prozent: 2.5, reverse_charge: false, hinweise: ["verzug"] },
    };

    expect(extractDmsProperties(invoice, payload)).toEqual({
      correspondent: "Hofmann Bau GmbH",
      Kundennummer: "K-10233",
      title: "RE-1",
      created: "2026-12-10",
      Kostenstelle: "4711",
      Bestellnummer: "PO-1",
      Zahlungsziel: 14,
      Skonto: 2.5,
      "Reverse Charge": false,
      Hinweise: ["verzug"],
    });
  });

  test("skips missing values and values that are no scalars or scalar lists", () => {
    const payload = { kunde: { name: "Hofmann" }, positionen: [{ beschreibung: "Wartung" }] };

    expect(extractDmsProperties(invoice, payload)).toEqual({ correspondent: "Hofmann" });
  });

  test("resolves $ref definitions and keeps x-dms-property next to a $ref", () => {
    const schema = {
      type: "object",
      definitions: {
        datum: { type: "string", format: "date" },
        person: { type: "object", properties: { name: { type: "string", "x-dms-property": "Mitarbeiter" } } },
      },
      properties: {
        eintritt: { $ref: "#/definitions/datum", "x-dms-property": "Eintritt" },
        person: { $ref: "#/definitions/person" },
      },
    };
    const payload = { eintritt: "2020-01-01", person: { name: "Erika Muster" } };

    expect(extractDmsProperties(schema, payload)).toEqual({ Eintritt: "2020-01-01", Mitarbeiter: "Erika Muster" });
    expect(prefillFromDms(schema, { Eintritt: "2020-01-01", Mitarbeiter: "Erika Muster" })).toEqual(payload);
  });

  test("stops at self-referencing definitions", () => {
    const schema = {
      definitions: { node: { type: "object", properties: { child: { $ref: "#/definitions/node" } } } },
      $ref: "#/definitions/node",
    };

    expect(extractDmsProperties(schema, { child: { child: {} } })).toEqual({});
    expect(prefillFromDms(schema, { title: "x" })).toEqual({});
  });
});

describe("prefillFromDms", () => {
  test("builds a nested payload from read properties and ignores unmapped ones", () => {
    expect(
      prefillFromDms(invoice, {
        correspondent: "Hofmann Bau GmbH",
        title: "RE-1",
        Kostenstelle: "4711",
        Bestellnummer: "PO-1",
        Status: "bezahlt",
        Unbekannt: "egal",
      }),
    ).toEqual({
      kunde: { name: "Hofmann Bau GmbH" },
      rechnung: { nummer: "RE-1", kostenstelle: "4711", status: "bezahlt" },
    });
  });

  test("coerces DMS values to the schema type and drops values that do not fit", () => {
    expect(
      prefillFromDms(invoice, {
        Kundennummer: 10233,
        created: "2026-12-10T00:00:00Z",
        Status: "storniert",
        Zahlungsziel: "14",
        Skonto: "2.5",
        "Reverse Charge": "true",
        Hinweise: "verzug",
      }),
    ).toEqual({
      kunde: { kundennummer: "10233" },
      rechnung: { datum: "2026-12-10" },
      konditionen: { zahlungsziel_tage: 14, skonto_prozent: 2.5, reverse_charge: true, hinweise: ["verzug"] },
    });

    expect(
      prefillFromDms(invoice, { Zahlungsziel: 2.5, Skonto: "", "Reverse Charge": "ja", Kundennummer: ["a"] }),
    ).toEqual({});
  });
});
