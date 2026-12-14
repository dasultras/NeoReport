import { expect, test } from "bun:test";
import { errorToast } from "./error-texts";

test("maps known statuses and falls back to the unreachable text", () => {
  expect(errorToast("render", 507).description).toBe(
    "Das PDF ist größer als der gesamte PDF-Speicher. Wende dich an die Administration.",
  );
  expect(errorToast("dmsStore", 503)).toEqual({
    type: "error",
    title: "Das PDF konnte nicht im DMS abgelegt werden.",
    description: "NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.",
  });
  expect(errorToast("batchRetry").description).toBe(errorToast("batchRetry", 500).description);
});

test("uses the invalid-input title for 422", () => {
  expect(errorToast("render", 422)).toEqual({
    type: "error",
    title: "Einige Angaben passen nicht zur Vorlage.",
    description: "Prüf die markierten Felder.",
  });
  expect(errorToast("dmsStore", 422).title).toBe("Das PDF konnte nicht im DMS abgelegt werden.");
});

test("maps the folder link repair statuses", () => {
  expect(errorToast("dvelopLink", 401).description).toBe(
    "Deine d.velop-Sitzung ist abgelaufen. Melde dich in d.velop neu an.",
  );
  expect(errorToast("dvelopLink", 404).description).toBe("Das Dokument oder die Akte gibt es in d.velop nicht mehr.");
  expect(errorToast("dvelopLink", 503)).toEqual({
    type: "error",
    title: "Die Aktenverknüpfung ist wieder fehlgeschlagen.",
    description: "NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.",
  });
});
