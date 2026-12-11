---
status: accepted
date: 2026-12-10
---

# DMS-Feldzuordnung über `x-dms-property` im `schema.json`

## Kontext

Vorlagen bilden Formularfelder auf DMS-Indexfelder ab ([d.velop](../integration/dvelop.md), [Paperless-ngx](../integration/paperless.md)). Gleichzeitig wird `schema.json` in das PDF/A-3b eingebettet, das auch an Externe geht ([ADR 0003](0003-datenschicht-im-pdf-a-3b.md), [ADR 0007](0007-envelope-per-wrapper.md)).

## Optionen

- `x-dms-property` direkt am Feld in `schema.json` mit sprechenden Feldnamen; Adapter lösen Namen zur Laufzeit auf
- Separate Mapping-Datei pro Vorlage und DMS (z. B. `dms-mapping.<dms>.json`) außerhalb von `schema.json`
- `x-dms-*` vor dem Einbetten aus `schema.json` strippen und das bereinigte Schema per `sys.inputs` übergeben

## Entscheidung

Gewählt: `x-dms-property` direkt in `schema.json` mit sprechenden Feldnamen, niemals instanzspezifischen DMS-IDs. Das Feld-Mapping bleibt direkt am Feld, und der Wrapper liest `schema.json` unverändert ohne das 128-KiB-CLI-Budget zu belasten. Eine eigene Mapping-Datei dupliziert JSON-Pointer neben dem Schema.

### Konsequenzen

- Gut: Eine Datei pro Vorlage beschreibt Formular, Validierung und DMS-Mapping; auch `x-internal`-Felder gehen ans DMS, ohne im PDF zu landen ([packages/shared/src/dms.ts](../../packages/shared/src/dms.ts)).
- Gut: Externe Empfänger sehen keine internen Repository- oder Property-IDs im eingebetteten Schema.
- Schlecht: DMS-Adapter mit stabilen IDs (z. B. d.velop `uniqueId`) müssen sprechende Namen über Verknüpfung oder `objdef` auflösen.
