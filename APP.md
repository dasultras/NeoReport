# Serverless Template Management (Typst WASM + PDF/A-3)

Leichtgewichtige Alternative zu klassischen Office-Server-Lösungen (wie Omnidocs) auf Basis von **Typst**, **WebAssembly (WASM)** und **PDF/A-3** mit eingebetteter JSON-Datenschicht.

## 1. Kernkomponenten

- **Templates-as-Code & Schema-Driven UI:**
  - Corporate Design (`@corp/design`), Layouts und bedingte Textbausteine liegen versioniert als Typst-Code vor.
  - Jedes Template besitzt eine `schema.json`, aus der das Frontend automatisch Eingabemasken für Fachabteilungen generiert.
- **Isomorphes WASM-Rendering:**
  - Derselbe Rust/WASM-Core läuft im **Browser** (direkte Live-Vorschau ohne Server-Roundtrip) und in **Serverless-Workern** (revisionssichere Finalisierung in wenigen Dutzend Millisekunden).
  - Dateisystem und Schriften werden über das Typst `World`-Trait im RAM bzw. dynamisch aus Object Storage (S3/R2) bereitgestellt.
- **PDF/A-3 + JSON-Datenschicht:**
  - Das erzeugte Dokument ist ein langzeitarchivierbares PDF/A-3 (ISO 19005-3) mit drei eingebetteten Dateien:
    - `payload.json` (`AFRelationship: /Data`) – Strukturierte Geschäftsdaten
    - `schema.json` (`AFRelationship: /Schema`) – Validierungsschema
    - `manifest.json` (`AFRelationship: /Source`) – Template-ID, Version & Metadaten
- **Verlustfreies Round-Trip-Editing:**
  - Ein fertiges PDF/A-3 kann jederzeit wieder in den Editor geladen werden: `manifest.json` und `payload.json` stellen die passende Template-Version und alle Eingaben ohne OCR oder Text-Scraping wieder her.

## 2. DMS-Integration (Adapter-Pattern)

- **DMS-agnostischer Render-Core:** Der WASM-Service erzeugt ausschließlich das selbstbeschreibende PDF/A-3 und publiziert ein Event (z. B. CloudEvents).
- **Dünne Ingest-Konnektoren:** Zielsystem-Adapter (für SharePoint, d.velop, ELO, DocuWare, Paperless-ngx) extrahieren `payload.json` aus dem PDF-Container und mappen die Felder auf die jeweiligen DMS-Indexmasken.

## 3. Relevante Open-Source-Bausteine

- **Engine & WASM:** `typst/typst`, `Myriad-Dreamin/typst.ts`, `tfachmann/typst-as-lib`
- **PDF/A-3 & Validierung:** `veraPDF` (CI/CD-Konformitätsprüfung), `ZUGFeRD/mustangproject` (Referenz für `AFRelationship`-Handling)
