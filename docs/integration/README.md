# Integrations-Strategie: Adapter-Pattern

- **DMS-agnostischer Core:** Der Rust/WASM-Core (`render_svg`, `render_pdfa3`, `extract_envelope`) sowie die Schema-UI (Zod + RJSF) bleiben vollständig unabhängig vom Ziel-DMS.
- **Gekapselte Zielsystem-Adapter:** DMS-spezifische Logik liegt isoliert in dünnen Adapter-Paketen (z. B. `packages/adapter-dvelop`), ergänzt durch `pg-boss` für zuverlässige asynchrone Ingest- und Webhook-Jobs.
- **Kein eigenes LDAP-Handling:** Authentifizierung und Aktenberechtigungen werden über den bestehenden Identity Provider des Kunden/DMS delegiert (Silent SSO + Rechtevererbung im Kontext des angemeldeten Sachbearbeiters).
