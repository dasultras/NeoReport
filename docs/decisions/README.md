# Architekturentscheidungen

Architecture Decision Records (ADRs) im Format [MADR](https://adr.github.io/madr/). Ein ADR hält fest, warum das System so gebaut ist. Wie es aktuell funktioniert, steht in [APP.md](../APP.md) und den übrigen Docs.

## Was rein soll

Grundsatzentscheidungen, nach deren Warum in einem Jahr jemand fragen könnte und die der Code nicht beantwortet, etwa Prozessgrenzen, Datenhaltung, Dateiformate, öffentliche Schnittstellen oder Laufzeit-Dependencies.

Nicht rein gehören Fachregeln und Abläufe (sie stehen in [APP.md](../APP.md)), CI, Tooling, Code-Stil und Entscheidungen, die nur einen PR betreffen. Die stehen in der PR-Beschreibung.

## Wie

- Ein ADR pro Grundsatzentscheidung. Folgeentscheidungen stehen als Konsequenzen darin, nicht in eigenen ADRs.
- Höchstens 30 Zeilen, ein bis drei Sätze oder Stichpunkte je Abschnitt, nur ernsthaft erwogene Optionen.
- Details nicht wiederholen, sondern auf Code und Docs verlinken.
- Dateiname `NNNN-titel-in-kebab-case.md`, fortlaufend nummeriert. Ein neues ADR kommt mit `status: accepted` in den PR der Umsetzung und in die Übersicht.
- Angenommene ADRs bleiben unverändert. Ändert sich eine Entscheidung, ersetzt sie ein neues ADR. Das alte bekommt nur `status: superseded by ADR-NNNN`, die Übersicht den Hinweis „abgelöst durch NNNN“.

## Übersicht

| ADR                                                 | Entscheidung                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------- |
| [0001](0001-typst-statt-office-server.md)           | Typst statt Office-Server                                            |
| [0002](0002-git-als-single-source-of-truth.md)      | Git ist die Single Source of Truth für Vorlagen, kein eigener Editor |
| [0003](0003-datenschicht-im-pdf-a-3b.md)            | Das PDF/A-3b trägt seine Daten selbst                                |
| [0004](0004-zwei-compiler-mit-gepinnter-version.md) | Zwei fertige Typst-Compiler auf derselben Version                    |
| [0005](0005-eine-instanz-pro-kunde.md)              | Eine Instanz pro Kunde                                               |
| [0006](0006-pg-boss-als-job-queue.md)               | pg-boss in PostgreSQL als Job-Queue                                  |
| [0007](0007-envelope-per-wrapper.md)                | Ein Wrapper des Servers hängt den Envelope an                        |
| [0008](0008-dms-mapping-im-schema.md)               | DMS-Feldzuordnung über `x-dms-property` im `schema.json`             |
| [0009](0009-pdf-ablage-im-volume.md)                | Erzeugte PDFs liegen befristet in einem Volume                       |
| [0010](0010-vorlagen-id-unabhaengig-vom-ordner.md)  | Verschachtelte Vorlagen haben eine pfadunabhängige ID                |
| [0011](0011-vorlagenquellen.md)                     | Repository-ID und Vorlagen-ID bilden zusammen die Referenz           |
| [0012](0012-ordnerfreigaben.md)                     | Git versioniert Freigaben pro Ordner, PostgreSQL die Mitgliedschaft  |
| [0013](0013-verwaltungsrollen.md)                   | Better Auth prüft Verwaltungsrollen                                  |
| [0014](0014-oidc-anbieterwechsel.md)                | Eine zweite Anmeldung bestätigt den Wechsel der OIDC-Identität       |
| [0015](0015-vorlagenpruefung.md)                    | NeoReport prüft und veröffentlicht einen festen Git-Commit           |
| [0016](0016-rechnungsimport-mit-camel.md)           | Apache Camel importiert Rechnungen in einem eigenen Prozess          |
| [0017](0017-render-events-ueber-rabbitmq.md)        | RabbitMQ verteilt Render-Events als optionaler Broker                |

## Vorlage

```markdown
---
status: accepted
date: YYYY-MM-DD
---

# Gewählte Lösung als kurzer Satz

## Kontext

Welches Problem, welche Randbedingung?

## Optionen

- Gewählte Option
- Verworfene Option

## Entscheidung

Gewählt: „Gewählte Option“, weil …

### Konsequenzen

- Gut: …
- Schlecht: …
```
