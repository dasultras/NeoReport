---
status: accepted
date: 2026-12-10
---

# Git ist die Single Source of Truth für Vorlagen, kein eigener Editor

## Kontext

Vorlagen, Textbausteine, Corporate Design und Fonts brauchen Versionierung, Review und eine Freigabe durch die Fachverantwortlichen, bevor sie produktiv werden.

## Optionen

- Ein Kunden-Repo auf dem vorhandenen Git-Host, die App hält lokale Klone
- Vorlagen in der Datenbank mit eigenem Web-Editor

## Entscheidung

Gewählt: Git, weil Versionierung, Merge Requests, Freigabe per `CODEOWNERS` und CI-Prüfung (Kompilierung, veraPDF) fertig vom Git-Host kommen und Agents per MCP auf eigenen Branches arbeiten können.

### Konsequenzen

- Gut: Keine Vorlagen-Duplikate in der Datenbank und kein S3. Die App synchronisiert per Deploy Key und Webhook ([Infrastruktur](../APP.md#1-infrastruktur-1-instanz-pro-kunde)).
- Gut: Jedes PDF verweist im Manifest auf die Commit-SHA seines Vorlagenstands.
- Schlecht: Wer Git nicht kennt, pflegt Vorlagen nur über die Web-UI des Git-Hosts oder einen MCP-Agent.
