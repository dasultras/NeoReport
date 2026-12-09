# Architektur-Kurzfassung: Git-zentriertes Template Management (Typst WASM + PDF/A-3)

## Kernprinzip & Minimal-Infrastruktur

Ein **Git-Repository** dient als alleinige _Source of Truth_ für Templates (`main.typ`, `schema.json`), Design-Pakete (`@corp/design`) und **Corporate-Fonts** (`fonts/`). Dadurch entfällt ein separater Object Storage (S3) komplett – die gesamte Infrastruktur besteht im Betrieb aus nur **zwei Bausteinen**:

1. **App-Service (Bun + Hono + Rust/WASM-Core):** Hält einen lokalen Git-Klon (gesynct per Deploy Key & Webhook), liefert Templates/Fonts aus und übernimmt Rendering, Studio-UI, MCP-Server und DMS-Adapter.
2. **PostgreSQL:** Persistiert **Better Auth** (SSO, Mandanten/RBAC, MCP-OAuth), Audit-Logs und **pg-boss** (transaktionale Job-Queue für DMS-Webhooks und Retries).

---

## Die zwei Welten im System

### 1. Vorlagenverwaltung (Admin, Autoren & AI-Agents)

- **Infrastructure as Code:** Konfiguration der Instanz per Env-Vars (`GIT_REPO_URL`, Deploy Key, Branch, Webhook Secret).
- **Web Template Studio:** **CodeMirror 6** (inkl. Projekt-Branches, Diff-Ansicht und Zeilen-Historie via `git blame`), Live-Formular-Check (**RJSF**) und Echtzeit-Vorschau (**Typst-SVG**).
- **MCP-Server (über Better Auth):** Ermöglicht AI-Agents (z. B. Claude Code, Cursor), Altlasten auf eigenen Projekt-Branches 1:1 nach Typst zu migrieren und automatisch gegen WASM-Compiler und **veraPDF** zu prüfen.

### 2. Vorlagennutzung (Sachbearbeiter, DMS & Fachverfahren)

- **Headless REST-API:** `POST /render` erzeugt aus `templateId` + JSON-Payload ein archivfähiges **PDF/A-3b**.
- **DMS-Integration (z. B. d.velop documents):**
  - _Auth:_ Delegation an den **`d.ecs identity provider`** (kein eigenes LDAP-Handling, volle Aktenrechte des Sachbearbeiters).
  - _Einstieg:_ Über **Context Actions** direkt aus einer Akte (Prefill aus der d.velop Default-Source) oder einem bestehenden Dokument (Round-Trip) mit direkter Rückspeicherung als Dokument/Version.
- **Web-UI:** Startet wahlweise leer, per API/Link vorausgefüllt oder per Drag & Drop eines bestehenden PDF/A-3.

---

## Isomorpher Rust/WASM-Core (`typst-as-lib` + `lopdf`)

Ein einziges WASM-Artefakt läuft identisch im Browser und in Bun und kapselt drei Funktionen:

1. `render_svg()` – Schnelle Browser-Live-Vorschau ohne `pdf.js`.
2. `render_pdfa3()` – Erzeugt PDF/A-3b inkl. eingebetteter `payload.json` (`/Data`), `schema.json` (`/Supplement`) und `manifest.json` (`/Source` mit exaktem Git-Commit-SHA).
3. `extract_envelope()` – Liest die eingebetteten JSONs aus fertigen PDFs für verlustfreies Round-Trip-Editing (auf dem historischen Git-Commit) und den DMS-Ingest.
