---
status: accepted
date: 2026-12-14
---

# Vorlagen-ID und Ordnerpfad getrennt halten

## Kontext

Fachbereiche organisieren ihre Vorlagen in verschachtelten Ordnern. DMS-Verknüpfungen, Renderaufträge und PDF-Envelopes benötigen eine stabile Vorlagen-ID.

## Optionen

- Stabile ID in der Vorlage und fachlich frei organisierbare Ordner.
- Ordnerpfad als Vorlagen-ID verwenden.

## Entscheidung

Jede Vorlage gibt ihre ID als `x-template-id` in `schema.json` an. Beim Laden ordnet NeoReport die ID dem gefundenen Ordner zu.

## Konsequenzen

- Fachliche Ordner lassen sich umbenennen, ohne bestehende Zuordnungen zu ändern.
- Die Vorlagensuche meldet fehlende, ungültige oder doppelte IDs als Fehler.
