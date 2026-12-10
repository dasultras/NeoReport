# DMS-Integrationen (Adapter-Pattern)

- **DMS-agnostischer Core:** Rendering (`typst`-CLI, `typst.ts`), `extractEnvelope()` und die Schema-UI (RJSF + `@rjsf/validator-ajv8`) kennen kein Ziel-DMS.
- **Dünne Adapter-Pakete:** Zielsystem-Logik liegt isoliert pro DMS (z. B. `packages/adapter-dvelop`). Adapter starten die Erstellung aus dem DMS-Kontext, speichern das PDF/A-3 synchron im Kontext des angemeldeten Benutzers zurück und bilden Felder aus `payload.json` auf DMS-Indexfelder ab. `pg-boss` übernimmt nur Massen-Renders und DMS-Webhooks.
- **Kein eigenes LDAP-Handling:** Authentifizierung und Aktenberechtigungen werden an den bestehenden Kunden-/DMS-IdP delegiert (Silent SSO + Rechtevererbung im Benutzerkontext).

## Adapter

- [d.velop documents](dvelop.md)
- [Alfresco Community Edition](alfresco.md)
- [Paperless-ngx](paperless-ngx.md)

## Ziel-DMS nach Rolle

| DMS                | Rolle                                                  | Adapter                                          |
| ------------------ | ------------------------------------------------------ | ------------------------------------------------ |
| d.velop documents  | Erste Enterprise-Integration                           | Ja; entwickeln aber nur manuelle Tests möglich   |
| Paperless-ngx      | Dev und CI (Docker Compose, REST)                      | Ja; als Standardprodukt für CI Tests             |
| Alfresco Community | Feature-Analyse (CMIS, Kontextmenü-Extensions, Rechte) | Nein; Referenz für den DMS-neutrale Entwickelung |
| Sharepoint         | Feature-Analyse                                        | Nein; Referenz für den DMS-neutrale Entwickelung |

## Migration

- [Migrate Xential templates to Typst](xential-typst-migration.md)
