---
status: accepted
date: 2026-12-17
---

# Vorlagen über Repository-ID und Vorlagen-ID referenzieren

## Kontext

Teams pflegen Vorlagen unabhängig in Git. Dieselbe [Vorlagen-ID](0010-vorlagen-id-unabhaengig-vom-ordner.md) kann in mehreren Repositories vorkommen. Eine Git-Adresse kann sich ändern.

## Optionen

- Vorlagen-IDs installationsweit eindeutig halten und bei Kollisionen umbenennen.
- Eine stabile lokale Repository-ID mit der Vorlagen-ID kombinieren.

## Entscheidung

Alle Aufrufer und gespeicherten Referenzen verwenden das Paar `templateRepoId` und `templateId`. Die Repository-ID bezeichnet eine [Vorlagenquelle](../APP.md#vorlagenquellen) unabhängig von Git-Adresse, Branch und DMS.

## Konsequenzen

- Teams benötigen kein zentrales Register für Vorlagen-IDs. Ein Wechsel des Git-Host lässt Referenzen intakt.
- Beim Wechsel in ein anderes Repository ändert sich die Referenz. Es gibt keine automatische Suche anhand der Vorlagen-ID allein.
