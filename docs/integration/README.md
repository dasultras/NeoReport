# Integrations-Strategie: Adapter-Pattern

- **DMS-agnostischer Core:** Das Rendering (`typst`-CLI, `typst.ts`), `extractEnvelope()` sowie die Schema-UI (Zod + RJSF) bleiben vollständig unabhängig vom Ziel-DMS.
- **Gekapselte Zielsystem-Adapter:** DMS-spezifische Logik liegt isoliert in dünnen Adapter-Paketen (z. B. `packages/adapter-dvelop`), die Rückspeicherung läuft synchron im Kontext des angemeldeten Sachbearbeiters. `pg-boss` übernimmt nur Massen-Renders und DMS-Webhooks.
- **Kein eigenes LDAP-Handling:** Authentifizierung und Aktenberechtigungen werden über den bestehenden Identity Provider des Kunden/DMS delegiert (Silent SSO + Rechtevererbung im Kontext des angemeldeten Sachbearbeiters).
