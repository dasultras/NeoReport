# Architektur-Kurzfassung: Git-zentriertes Template Management (Typst + PDF/A-3)

## Kernprinzip & Minimal-Infrastruktur

Pro Kunde läuft eine eigene Instanz. Ein **Git-Repository** dient als _Source of Truth_ für Templates (`main.typ`, `schema.json`), Textbausteine (Typst oder Markdown), Design-Pakete (`@corp/design`) und **Corporate-Fonts** (`fonts/`). Weitere Repositories lassen sich optional per Tag unter eigenem Pfad bzw. Package-Namespace einbinden:

1. **App-Service (Bun + Hono + Typst-CLI):** Hält lokale Git-Klone (gesynct per Deploy Key & Webhook), liefert Templates/Fonts aus und übernimmt Rendering, Formular-UI, MCP-Server und DMS-Adapter.
2. **PostgreSQL:** Persistiert **Better Auth** (SSO, RBAC, MCP-OAuth), Audit-Logs und **pg-boss** (transaktionale Job-Queue für Massen-Renders und DMS-Webhooks).

---

## Die zwei Welten im System

### 1. Vorlagenverwaltung (Admin, Autoren & AI-Agents)

- **Infrastructure as Code:** Konfiguration der Instanz per Env-Vars (`GIT_REPO_URL`, Deploy Key, Branch, Webhook Secret, ...).
- **Kein eigener Editor:** Pflege über den Git-Host (Web-UI, Merge Requests); Kompilierung und **veraPDF**-Prüfung laufen in der CI vor dem Merge; gemergt wird nur mit Approval der Fachverantwortlichen (`CODEOWNERS` pro Textbaustein-Ordner).
- **MCP-Server (über Better Auth):** Ermöglicht AI-Agents (z. B. Claude Code, Cursor), Templates und Textbausteine auch ohne Typst-Kenntnisse zu pflegen und Altlasten auf eigenen Projekt-Branches 1:1 nach Typst zu migrieren, inkl. Vorschau über die Typst-CLI.

### 2. Vorlagennutzung (Sachbearbeiter, DMS & Fachverfahren)

- **Headless REST-API:** `POST /render` erzeugt aus `templateId` + JSON-Payload ein archivfähiges **PDF/A-3b**.
- **DMS-Integration (z. B. d.velop documents):**
  - _Auth:_ Delegation an den **`d.ecs identity provider`** (kein eigenes LDAP-Handling, volle Aktenrechte des Sachbearbeiters).
  - _Einstieg:_ Über **Context Actions** direkt aus einer Akte (Prefill aus der d.velop Default-Source) oder einem bestehenden Dokument (Round-Trip) mit synchroner Rückspeicherung im Benutzerkontext als Dokument/Version.
- **Web-UI:** Startet wahlweise leer, per API/Link vorausgefüllt oder per Drag & Drop eines bestehenden PDF/A-3.

---

## Rendering: Typst-CLI (Server) + typst.ts (Browser)

Zwei fertige Compiler, kein eigener Rust-Code:

1. **Vorschau (Browser):** `typst.ts` (WASM) rendert inkrementell SVG, ohne Server-Roundtrip und ohne `pdf.js`.
2. **Finalisierung (Server):** Die `typst`-CLI erzeugt per `--pdf-standard a-3b` das PDF/A-3b inkl. eingebetteter `payload.json` (`/Data`), `schema.json` (`/Supplement`) und `manifest.json` (`/Source` mit Commit-SHA je Repository und Typst-Version). Ein Prozess pro Render über `Bun.$`, immer mit `--ignore-system-fonts --ignore-embedded-fonts --font-path <repo>/fonts`, damit Server und Browser dieselben Fonts nutzen.
3. **Extraktion:** `extractEnvelope()` liest die eingebetteten JSONs per `pdf-lib` aus fertigen PDFs, für Round-Trip-Editing und den DMS-Ingest, im Browser wie im Server.

Bei gleicher Typst-Version sind die Seiteninhalte von CLI und typst.ts byte-identisch. Die Version ist zentral gepinnt (aktuell Typst 0.14.2 + typst.ts 0.7.0; Typst 0.15 erst mit stabilem typst.ts 0.8). Ein Upgrade erfolgt erst, wenn die CI alle aktuellen Templates mit alter und neuer Version kompiliert und kein Layout-Drift auftritt.

**Fonts** kommen immer aus `fonts/` im Repo: lokal in VS Code (Tinymist `fontPaths`), im Browser über einen Font-Endpunkt des App-Service hinter Login. Erlaubt die Font-Lizenz keine Auslieferung an den Browser, rendert der Server die Vorschau per CLI (`--format svg`; SVG enthält nur Glyphen-Umrisse, keine Font-Dateien).

---

## Round-Trip

- Das Payload wird immer in die **aktuelle** Template-Version geladen; das alte PDF bleibt unverändert im Archiv.
- Commit-SHA und Typst-Version im Manifest dienen nur der Nachvollziehbarkeit – historische Template-Stände werden nie neu kompiliert.
- Kompatible Schema-Änderungen (neue optionale Felder) brauchen keine Migration; inkompatible erhöhen die Schema-Version in `schema.json` und beschreiben die Migration deklarativ (`default`, `x-renamed-from`). Code-Migrationen nur bei echtem Bedarf.
- Felder mit `x-internal` dürfen nicht `required` sein, da sie im eingebetteten Payload fehlen.
- Eingelesene PDFs gelten als Fremdeingabe: Payload mit demselben Validator wie das Formular (`customizeValidator()`) gegen das Schema prüfen, `templateId` gegen das Repository prüfen, Index-Werte nie ungeprüft übernehmen.
