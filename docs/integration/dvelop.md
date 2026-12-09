# d.velop documents

Custom Code im Adapter (`packages/adapter-dvelop`):

- **Auth & Rechte (Entra ID / LDAP):** Delegation an den `d.ecs identity provider` — Validierung des `AuthSessionId`-Cookies über `/identityprovider/validate` (hinter d.velop Approuter) oder OIDC via `d.ecs open id provider` inkl. Scope `session`. Alle DMS-Aufrufe laufen mit den exakten Rechten des Sachbearbeiters.
- **Einstieg aus Akte & Dokument:** Einbindung ins d.velop-Kontextmenü per **Context Actions** (`extensions.json` On-Prem, `/dms/extensions` Cloud):
  1. **Akte → „Dokument aus Vorlage erstellen“:** Übergibt `repoId` & `dossierId`; Adapter lädt Akten-Metadaten per DMSApp API (d.velop Default-Source) und füllt das RJSF-Formular vor.
  2. **Dokument → „Vorlagendaten bearbeiten“:** Übergibt `repoId` & `docId`; Adapter lädt das PDF/A-3, liest per `extractEnvelope()` `manifest.json` + `payload.json` aus und öffnet das Payload in der aktuellen Template-Version.
- **Rückspeicherung & Versionierung:** Ablage des neuen PDF/A-3 über die **DMSApp API** als neue Dokumentversion oder neues Dokument in der Akte inkl. Aktualisierung der DMS-Indexfelder — synchron im Benutzerkontext, ohne Queue-Retry.
- **Aktenplan- & Feld-Mapping:** Stabile Property-ID per Annotation im Template-Schema (z. B. `"x-dms-property": "6"` oder UUID), kein Matching über `displayName`. IDs zwischen Staging und Produktion abgleichen.
- **Vorlagen-Filter:** Die Context Action bietet nur Templates an, deren `x-dms-categories` die Kategorie der Akte enthält; Vorlagenpflege und `veraPDF`-QS laufen über Git.
