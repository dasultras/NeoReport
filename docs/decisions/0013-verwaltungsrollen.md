---
status: accepted
date: 2026-12-17
---

# Verwaltungsrollen mit Better Auth prüfen

## Kontext

Eine Person kann mehrere Verwaltungsaufgaben übernehmen. Beim Löschen einer verwendeten Rolle müssen die Zuweisungen und der letzte administrative Zugang auch bei gleichzeitigen Änderungen konsistent bleiben.

## Optionen

- Die Anwendung ruft die einzelnen Endpunkte für Rollen und Mitglieder von Better Auth direkt auf. Zwischen dem Ersetzen von Zuweisungen und dem Löschen der Rolle können weitere Änderungen eintreffen.
- Die Anwendung verwendet die Rollen und die Berechtigungsprüfung von Better Auth und bündelt Änderungen in einer PostgreSQL-Transaktion.

## Entscheidung

NeoReport verwendet [Dynamic Access Control](https://better-auth.com/docs/plugins/organization#dynamic-access-control) für die Verwaltungsaktionen. Die [Rollenverwaltung](../APP.md#verwaltung) schreibt Rollen und Zuweisungen gemeinsam in die Tabellen des Organization Plugin. Die Prüfung des angezeigten Stands und der letzte administrative Zugang gehören zur selben Transaktion.

## Konsequenzen

- Better Auth bleibt die einzige Quelle für Verwaltungsrollen. Die [Vorlagenfreigaben](0012-ordnerfreigaben.md) bleiben unabhängig davon in Git.
- Die schreibenden Endpunkte des Organization Plugin bleiben geschlossen. Bei einem Update von Better Auth müssen das Speicherformat und die Berechtigungsprüfung zusammen getestet werden.
