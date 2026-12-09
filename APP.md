# Git-basiertes Template Management (Typst + PDF/A-3)

Leichtgewichtige Alternative zu klassischen Office-Server-Lösungen (wie Omnidocs) auf Basis von **Typst**, **Git** und **PDF/A-3** mit eingebetteter JSON-Datenschicht.

## 1. Kernkomponenten

- **Git als Single Source of Truth (eine Instanz pro Kunde):**
  - Jeder Kunde betreibt eine eigene Instanz mit eigenem Git-Repository für Templates, `schema.json`, Corporate Design (`@corp/design`), Textbausteine und Fonts.
  - Optional lassen sich weitere Repositories einbinden (z. B. ein konzernweites Design-Paket oder die Textbaustein-Bibliothek einer Abteilung), jeweils per Tag unter eigenem Pfad bzw. Package-Namespace.
  - Kein eigener Editor: Die Pflege läuft über den Git-Host (Web-UI, Merge Requests) und KI-Agents.
- **Textbausteine für alle:**
  - Textbausteine liegen wahlweise als Typst-Code oder als Markdown vor (gerendert über `cmarker`), damit auch Fachabteilungen sie ohne Typst-Kenntnisse pflegen können.
  - KI-Agents ändern Templates und Textbausteine auf eigenen Branches: Entwickler direkt im Repository, alle anderen über den MCP-Server. Kompilierung und `veraPDF`-Prüfung laufen in der CI vor dem Merge.
- **Schema-Driven UI:** Jedes Template besitzt eine `schema.json`, aus der das Frontend automatisch Eingabemasken für Fachabteilungen generiert.
- **Rendering:**
  - Im **Browser** rendert `typst.ts` (WASM) die Live-Vorschau ohne Server-Roundtrip; im **App-Service** erzeugt die offizielle `typst`-CLI das finale PDF/A-3b (~60 ms pro Dokument).
  - Beide laufen auf derselben gepinnten Typst-Version und liefern identisches Layout. Templates, Packages und Fonts kommen aus dem lokalen Git-Klon.
- **PDF/A-3 + JSON-Datenschicht:**
  - Das erzeugte Dokument ist ein langzeitarchivierbares PDF/A-3b (ISO 19005-3) mit drei eingebetteten Dateien:
    - `payload.json` (`AFRelationship: /Data`) – Strukturierte Geschäftsdaten
    - `schema.json` (`AFRelationship: /Supplement`) – Validierungsschema
    - `manifest.json` (`AFRelationship: /Source`) – Template-ID, Commit-SHA je eingebundenem Repository und Typst-Version
- **Verlustfreies Round-Trip-Editing:**
  - Ein fertiges PDF/A-3 kann jederzeit wieder in die Formular-UI geladen werden: `manifest.json` und `payload.json` stellen die passende Template-Version und alle Eingaben ohne OCR oder Text-Scraping wieder her.

## 2. DMS-Integration (Adapter-Pattern)

- **DMS-agnostischer Core:** Rendering und Schema-UI kennen kein Ziel-DMS.
- **Dünne Adapter:** Zielsystem-Adapter (d.velop, SharePoint, ELO, DocuWare, Paperless-ngx) starten die Erstellung aus dem DMS-Kontext, speichern das PDF/A-3 im Namen des angemeldeten Benutzers zurück und mappen die Felder aus `payload.json` auf die DMS-Indexfelder. Details: [docs/integration](docs/integration/README.md).

## 3. Relevante Open-Source-Bausteine

- **Engine:** `typst/typst` (CLI, Server), `Myriad-Dreamin/typst.ts` (Browser)
- **PDF-Extraktion:** `Hopding/pdf-lib`
- **Markdown in Typst:** `cmarker` (Typst Universe)
- **PDF/A-3 & Validierung:** `veraPDF` (CI/CD-Konformitätsprüfung), `ZUGFeRD/mustangproject` (Referenz für `AFRelationship`-Handling)

## 4. Offene Punkte

- **Nachbearbeitung im fertigen Dokument:** Omnidocs-Nutzer ändern das fertige Word-Dokument frei. Ob Formular + Markdown-Freitextfelder reichen, mit 2–3 Pilotkunden validieren.
- **Barrierefreiheit:** Früh entscheiden, ob PDF/UA bzw. PDF/A-3a nötig ist (öffentliche Hand) – Templates müssen dafür getaggt aufgebaut sein.
- **Font-Lizenzen:** Pro Kunde prüfen, ob Corporate-Fonts an den Browser ausgeliefert werden dürfen; sonst Vorschau serverseitig.
- **d.velop Cloud:** Eine Instanz pro Kunde vs. mandantenfähiges Cloud-App-Modell mit d.velop klären; bis dahin On-Prem.
- **d.velop Ablage:** Prüfen, dass d.velop das PDF/A-3 unverändert speichert und die Anhänge erhalten bleiben.
