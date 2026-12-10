---
status: accepted
date: 2026-12-10
---

# Das PDF/A-3b trägt seine Daten selbst

## Kontext

Fertige Dokumente sollen sich später verlustfrei wieder in die Formular-UI laden lassen, auch wenn sie nur noch im DMS oder beim Empfänger liegen.

## Optionen

- `payload.json`, `schema.json` und `manifest.json` per `pdf.attach` im PDF/A-3b einbetten
- Payload nur in der App-Datenbank speichern
- Daten per OCR oder Text-Extraktion zurückgewinnen

## Entscheidung

Gewählt: Einbettung, weil das PDF dann unabhängig von App-Datenbank und DMS vollständig bleibt und PDF/A-3 eingebettete Dateien normkonform erlaubt (ISO 19005-3). OCR ist verlustbehaftet.

### Konsequenzen

- Gut: Round-Trip per Drag & Drop, DMS-Adapter lesen die Daten mit `extractEnvelope()` ([Datenschicht](../APP.md#eingebettete-pdfa-3b-datenschicht-iso-19005-3)).
- Schlecht: Das Payload geht mit dem PDF an Externe. Interne Felder brauchen `x-internal` und dürfen nicht `required` sein.
- Schlecht: Eingelesene PDFs sind Fremdeingabe, und Schema-Änderungen brauchen Versionen und deklarative Migrationen ([Round-Trip-Regeln](../APP.md#round-trip-regeln)).
