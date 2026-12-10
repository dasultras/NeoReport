# d.velop documents – Integrationsplan

Der Adapter `packages/adapter-dvelop` öffnet die Formular-UI aus einer Akte oder einem Dokument, lädt DMS-Metadaten, rendert mit dem Typst-Core und legt das PDF/A-3b im Benutzerkontext ab. Ein bestehendes PDF mit Plattform-Envelope lässt sich als neue Version erzeugen. Grundlage ist zunächst eine On-Premises-Instanz pro Kunde gemäß [Plattformkonzept](../../APP.md).

## 1. Referenzverhalten

Die ausgelieferte App d.velop template management 3.3.4 verbindet DMSApp und Identityprovider mit Xential oder SmartDocuments. Die folgende Übersicht ordnet die beobachteten Schnittstellen dem Adapter zu. Die Originalpfade sind relativ zu `/templatemanagement`. [Lokales App-Archiv](dvelop.local/templatemanagement.zip) · [SDK und Admin-/User-Handbuch](dvelop.local/drive-download-20261209T194720Z-1-001.zip)

Die Pfade lassen sich statisch in `Dvelop.TemplateManagement.Remote.dll` nachprüfen (`EndpointDefinitions`, REA 7.0.0, Modul-ID `052f6e37-a0f5-41b3-9582-54d4026cfb09`). Der Ablauf stützt sich auf die Handler und das Adminkapitel zum Servicebenutzer.

| Original | Funktion | Abbildung im Ziel |
| :-- | :-- | :-- |
| `GET /`, `GET /Extensions/DmsObject`, `GET /Extensions/Config` | HAL-Einstieg, Kontextaktion für Akten und Dokumente, Kacheln in der d.velop-Konfiguration | DMS-Registrierung per POST. Config-Kachel bei Bedarf via HAL-Link `configfeatures`. |
| `GET /InstallationTest/{RepoId}`, `GET /Translations/{Scope}` | Verbindungstest, Übersetzungen | Admin-Diagnose und vorhandene App-Übersetzungen |
| `/Configuration[/{RepoId}]`, `…/Groups`, `…/Features`, `…/TemplateSystem`, DB-Setup | Repository-Konfiguration, Rollen, Features und Zugang zum Vorlagensystem | Deployment-Konfiguration, IdP-Gruppen und Git-Vorlagen. Vorlagenprodukt- und DB-Setup sind Teil des Deployments. |
| `/Admin/{RepoId}/LinkedTemplate[/{id}]`, Unterobjekte `DocTypeProperty`, `MultiFieldGroup`, `IncludeImagesCondition`, `DataExportConfig` | Vorlage mit Quell- und Zielkategorie verknüpfen, Eigenschaftsfilter, Wiederholgruppen, Bildfilter und Export | Versionskontrollierte Zuordnungen je Verknüpfung, lesende Diagnose. `DocTypeProperty.PropertyValue` ist ein Regex-Filter auf dem **Kontextobjekt** (`TemplateTreeService`). |
| `GET /Template/{RepoId}[/{TemplateId}]`, `GET /Template/TemplateTree/{RepoId}/{DocId}`, `GET /Template/Categories/{RepoId}`, `GET /Template/DocumentMetadata/{RepoId}/{DocId}` | Katalog, Kontextfilter, Kategorien und Vorbelegung | Vorlagenauswahl und JSON-Prefill aus DMS und Benutzerprofil |
| `POST /Template/{RepoId}`, `/Template/DocumentImport/{RepoId}/{ImportJobId}` und `…/SuccessCallback` | Ticket, Erstellung, Direktablage bzw. Bestätigung im DMS-Speicherdialog | Synchroner Render und Store. Der DMS-Speicherdialog bleibt für Kunden mit interaktiver Ablage ein eigener Modus. |
| `/Document/{RepoId}/…` | Wizard-Resume und Callbacks für externe Renderer. Das Original markiert `POST /Document/{RepoId}/Document/XentialCallback` mit `AllowAnonymous`. | Das interne Rendering läuft über den Core. [Xential-Referenzlauf für die Migration](xential-typst-migration.md) |
| `/SessionManagement/{RepoId}/…`, `/tenantadmin/tenantconfig`, `/dvelop-cloud-lifecycle-event` | Gremien-/Sitzungsdienst und Cloud-Lifecycle | Gremiendaten sind ein gesonderter Funktionsbereich. Tenant-Onboarding und Lifecycle: [Cloud-Betrieb](#7-cloud-betrieb). |

Der originale Direktimport verwendet die Session eines Servicebenutzers auf Basis eines API-Keys. Beim interaktiven Import schließt der angemeldete Benutzer die Ablage im DMS-Dialog ab. Unser Adapter verwendet für die Direktablage die Session des angemeldeten Benutzers. Xential liefert dem Original XML mit den Antworten. Der Adapter nutzt stattdessen den Payload und die stabilen Property-IDs aus der Git-Vorlage. [Lokales Admin-Handbuch und App-Archiv](dvelop.local/)

## 2. Session und Kontextaktionen

- **On-Premises-Gateway:** Für den Pilot in der Gateway-Konfiguration unter **Apps** einen Eintrag mit App-Name und Ziel-URL des Bun-Dienstes anlegen. Instanz-ID, Version und Session-Affinität sind zusätzliche Angaben. Host und Port des Bun-Dienstes müssen vom Gateway erreichbar sein. Den registrierten App-Pfad und die Cookie-Weitergabe mit der Zielversion testen. [d.velop – Betriebsmodi und Gateway-Registrierung](https://help.d-velop.de/dev/getting-started-cloud-on-premises-oder-hybrid) · [d.velop – Felder der manuellen App-Registrierung](https://help.d-velop.de/docs/en/pub/connect-salesforce-crm-admin/3.10/installing-and-uninstalling-the-solution/installing-dvelop-connect-for-salesforce-crm-for-dvelop-documents-on-premises)
- **Session:** Die App läuft für Silent SSO über den d.velop-Gateway auf derselben Origin. `GET /identityprovider/validate` prüft das `AuthSessionId`-Cookie bzw. den Bearer-Token und liefert die SCIM-Identität und Gruppen. Bei abgelaufener Session zu `GET /identityprovider/login` mit einem geprüften lokalen Rücksprung. `GET /identityprovider/scim/groups[/{id}]` ist für die Admin-Gruppenauswahl relevant. Better Auth bleibt der Zugang der Plattform. Für DMS-Aufrufe braucht auch ein über Better Auth angemeldeter Benutzer eine gültige d.velop-Session. Den OIDC-Session-Übergang separat gegen die Zielversion prüfen. [Identityprovider API](https://help.d-velop.de/dev/documentation/identityprovider) · [d.velop – Authentifizierung über den Identityprovider](https://help.d-velop.de/dev/getting-started-basics/)
- **Berechtigungen:** DMS-Lesen, Validieren, Hochladen, Versionieren und Verknüpfen unter derselben Benutzer-Session. Repository- und Vorlagenrollen anhand der konfigurierten IdP-Gruppen prüfen. Kontext- und Versions-ID aus Browser oder PDF sind untrusted input. Der Adapter prüft ID, Objekttyp, Kategorie, passende Verknüpfung und Rechte erneut beim Speichern.
- **Rollen der Referenz-App:** `ClaimTransformationMiddleware` leitet `--tm-admin` und `--tm-user` aus den konfigurierten Gruppen unter `Roles.Administration` und `Roles.Users` ab. Beim Abgleich der Admin-Rechte im Altbestand sind `DC4885EF-A72C-4489-95A1-F37269D6E48D` (Built-In Admin) und `6DB690CB-EA1B-4D45-B00B-63A2E7B21816` (Tenant Admin) relevant. Die Zielkonfiguration verwendet die im Kunden-IdP freigegebenen Gruppen.
- **Registrierung:** Ein Admin registriert die Aktionen per `POST /dms/extensions` mit `id`, `context: "DmsObjectDetailsContextAction"`, `uriTemplate`, `captions[]`, `activationConditions[]` und optional `iconUri`, `target`. `GET /dms/extensions` zeigt die Registrierung an. Über die zurückgegebene `Location` kann der Admin die Aktion löschen und bei Bedarf neu registrieren. Die App des Originals kündigt ihren Descriptor über den älteren HAL-Link `dmsobjectextensions` an. [DMS-App-API – Context Actions](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf#page=77)
- **Einstiege:** `GET /{app}/client?repoId={repository.id}&docId={dmsobject.property_document_id}&mode=create` für die Erstellung, gleicher Einstieg mit `mode=edit` für die Bearbeitung. Bedingungen prüfen Repository und DMS-Kategorie. Bei `mode=edit` prüft der Adapter zusätzlich, ob die Hauptdatei ein unterstütztes Envelope hat. Akten werden aus der DMS-Objektdefinition bzw. dem DMS-Objekttyp erkannt. `property_filemimetype=application/vnd.dvelop.folder` ist ein im Original verwendetes Signal. Beim Einstieg aus einem Dokument ohne eindeutig gewählte Akte erfolgt keine implizite Aktenverknüpfung.
- **Datei-Filter:** Der DMSApp-Vertrag führt `dmsobject.property_filetype` als Dateityp und zeigt `dmsobject.mainblob.content_type` in einem MIME-Filter für `DmsObjectDetailsPreview`. Den MIME-Filter für `DmsObjectDetailsContextAction` in der Zielversion prüfen. Der Server validiert das Envelope unabhängig von der sichtbaren Aktion. [DMS-App-API – Eigenschaften von Detailaktionen](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf#page=79) · [DMS-App-API – MIME-Filter im Vorschau-Beispiel](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf#page=81)
- **Hintergrundbetrieb:** Für automatische Registrierung ist `POST /identityprovider/appsession` ein möglicher späterer Weg. Massenablage im Benutzerkontext braucht zudem eine freigeschaltete Vertrauensstellung für `GET /identityprovider/impersonatesession`. Der Job speichert die Benutzer-ID, holt bei Ausführung eine befristete Session und meldet Berechtigungsfehler pro Dokument.

## 3. Ausgehende DMSApp-Aufrufe

Pfade relativ zu `/dms`. Verträge aus der lokalen `Dms-main`-OpenAPI und dem SDK. Dort nachbelegte Routen wie `validvalues` und Vorabvalidierung gegen die eingesetzte d.velop-Version prüfen. [DMS-App-API](https://help.d-velop.de/dev/documentation/dms-app) · [Mitgeliefertes SDK](dvelop.local/drive-download-20261209T194720Z-1-001.zip)

| Methode und Pfad | Eingaben und Ergebnis | Bedarf |
| :-- | :-- | :-- |
| `GET /r`, `GET /r/{repo}` | Verfügbare Repositories und Verbindungsprüfung | Diagnose |
| `GET /r/{repo}/source` | Default-Source mit `id`, Kategorien und Properties. Rückgabe für `sourceId` verwenden. Das Default-Mapping übersetzt die Source-Werte in die jeweilige DMS-Kategorie. | Kern |
| `GET /r/{repo}/objdef` | Kategorien und Properties mit `id`, `uniqueId`, Typ, Pflichtstatus, Listen- und Größenlimits. Je Repository für Vorlagenfilter, Field Binding und Validierung. | Kern |
| `GET /r/{repo}/o2m/{id}?sourceid={sourceId}` | HAL-Metadaten im Source-Kontext. Ohne `sourceid` können nur ID und Links zurückkommen. Für Re-Edit Dateilink aus der ausgewählten Dokumentversion oder Hauptdatei verwenden, z. B. `_links.mainblobcontent.href`. | Kern |
| `GET /r/{repo}/o2m/{id}/v`, `GET /r/{repo}/o2m/{id}/v/{versionId}` | Version/en und deren Dateilinks. Re-Edit hält die beim Laden ausgewählte Basisversion fest. | Versionierung |
| `POST /r/{repo}/storevalidate`, `POST /r/{repo}/o2/{id}/update/validate` | Validierung mit `type`, `objectDefinitionId`, `systemProperties`, `extendedProperties`, `multivalueExtendedProperties`, optional `dossierId` bei Anlage bzw. `id` beim Update. Feldfehler ans Formular geben. | Vorabvalidierung |
| `POST /r/{repo}/validvalues/p/{propertyId}` | `objectDefinitionId` und ggf. `extendedProperties` für DMS-Wertelisten. SDK meldet Fehlercode `254` für fehlende Werte und belegt keine abhängige Werteliste. Abhängiges Verhalten in der Kundenversion prüfen. | Bei DMS-Wertelisten |
| `POST /r/{repo}/blob/chunk` | `application/octet-stream` → `201 Location` als `contentLocationUri`. Weitere Bytes sequenziell an diese URI. Bei Upload-Fehler die gesamte Übertragung neu beginnen. | Kern |
| `POST /r/{repo}/o2m` | Body als `application/hal+json` mit `filename`, `sourceId`, `sourceCategory`, `contentLocationUri`, `sourceProperties: {properties: [{key, values: string[]}]}` und ggf. `parentId`. `201 Location` enthält die Objekt-URI. Ergebnis auf fehlgeschlagene Aktenverknüpfung prüfen. | Kern |
| `PUT /r/{repo}/o2m/{id}` | Neue Version mittels `contentLocationUri`, `filename`, Source-Werten und ggf. `alterationText`. Nur absichtlich geänderte Indexwerte senden. | Versionierung |
| `POST /r/{repo}/o2m/{parent}/children` | `{dmsObjectIds: [id]}` für die Nachverknüpfung. Bei `207` Ergebnis je Objekt auswerten. | Bei separater Aktenverknüpfung |
| `PUT /r/{repo}/o2m/{id}/v/current` | Status und Bearbeiter der bestehenden Version ändern, wenn der Kundenablauf das verlangt. Body mit `sourceId` und `sourceProperties`. | Bei Statuswechsel |
| `POST /r/{repo}/new`, `GET /new` | Interaktiver DMS-Speicherdialog. POST sendet `{storeObjects: [...]}` mit Blob und Indexwerten sowie ggf. `successCallbackUri`. Der Browser öffnet die `Location`. | Bei DMS-Speicherdialog |
| `GET /r/{repo}/srm` | Sucht DMS-Bilder und Adressen über Default-Source, Kategorie-, Property- und Elternfilter, sofern für die Verknüpfung konfiguriert. | Bei Bild- oder Adressquellen |

## 4. Eingehende Endpunkte des Adapters

Die Namen sind ein Planungsentwurf relativ zu `/{app}`. Bestehende Plattformfunktionen für Schema, RJSF, Validierung und Render werden wiederverwendet.

| Methode und Pfad | Vertrag | Bedarf |
| :-- | :-- | :-- |
| `GET /`, `GET /extensions/config` | HAL-Einstieg und d.velop-Konfigurationskachel, wenn der Adapter in der d.velop-Konfiguration erscheinen soll | Bei d.velop-Konfigurationskachel |
| `GET /client` | Sessiongebundener Einstieg über `repoId`, `docId` und `mode` (`create` oder `edit`) | Kern |
| `GET /api/{repoId}/objects/{docId}/templates` | Gültige Verknüpfungen mit `bindingId`, `templateId`, Titel, Schema-Referenz, Zielkategorie und Optionen für das Kontextobjekt | Kern |
| `GET /api/{repoId}/objects/{docId}/prefill?bindingId=…` | Validierter Ausgangs-Payload, DMS-Kontext und fehlende DMS-Pflichtfelder | Kern |
| `GET /api/{repoId}/objects/{docId}/envelope` | Hauptdatei laden und `extractEnvelope()` anwenden. Liefert `templateId`, migrierten Payload, verfügbare Edit-Verknüpfungen und DMS-Basisrevision. Altes PDF ohne Envelope als solches melden. | Versionierung |
| `POST /api/{repoId}/valid-values/{propertyRef}` | Zulässige Auswahlwerte aus DMS für Kontext, Vorlage und Zielkategorie. Feld muss für die Vorlage bzw. die Zielkategorie konfiguriert sein. | Bei DMS-Wertelisten |
| `POST /api/{repoId}/documents` | Render und Store mit `contextDocId`, `bindingId`, `mode` (`new` oder `version`) und `payload`. Im Versionsmodus `expectedVersion` und ggf. `alterationText`. Rückgabe `dmsObjectId`, `href` und Zustand der Verknüpfung. | Kern |
| `GET /admin/{repoId}/bindings`, `GET /admin/{repoId}/installation-test` | Repository-Verbindung, registrierte Kontextaktionen, aufgelöste Kategorien/Properties und nicht abbildbare Konfiguration. Zugriff über die Admin-Gruppen. | Admin-Diagnose |
| `POST /admin/{repoId}/extensions` | Registrieren oder aktualisieren im Admin-Kontext, abhängig vom Gateway-Setup | Bei Registrierung über die App |
| `POST /api/{repoId}/import-jobs/{jobId}/success` | Interaktiver Import. DMSApp sendet `_links.dmsobjectwithmapping.href` und ggf. `userdata`. Adapter prüft den relativen Objekt-Link und bestätigt das Ergebnis passend zu Repository und Importjob idempotent. Der Speichermodus kommt aus der geprüften Verknüpfung. [DMS-App-API – SuccessCallback](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf#page=56) | Bei DMS-Speicherdialog |
| `POST /api/{repoId}/jobs/serial`, `GET /api/{repoId}/jobs/{jobId}` | Serienbrief mit Link-Konfiguration, Kontext, Vorlagen-Payload, Empfängern und Gesamt-/Einzelmodus. Status, Resultate und Fehler je Empfänger. | Bei Serienbrief |

## 5. Konfiguration und Eingabefelder

| Ebene | Eingabefelder | Verhalten |
| :-- | :-- | :-- |
| Instanz | DMS-Basis-URL, App-Pfad am Gateway, Git-Referenz, Datenbank-Verbindung und Deployment-Secrets über die vorhandene Env-Konfiguration | DMS/App-Origin fest aus Deployment-Konfiguration. Vom Client gelieferte Hosts, Downloadpfade oder Callback-Ziele sind keine Konfigurationsquelle. |
| Repository | `repoId`, Benutzer- und Admin-Gruppen, Optionen für Speicherdialog, Bilder, Adressquellen und Datenexport | Gruppen-IDs aus dem IdP. `AddressManagementOptions` enthält Person, Organisation und Verteiler jeweils mit Kategorie und Property-Mapping. Bildoptionen umfassen Dateitypen, Seitengröße, Breite und benötigte Bild-Properties. |
| Verknüpfung | `templateId`, `DocTypeShow`, `DocTypeImport`, `DocTypeProperty[{PropertyId, PropertyValue}]`, `IsUnattended`, `IsSerialLetter`, `SerialSingleDocument`, `KeepEmpty`, `MultiFieldGroups[{GroupName, FieldIds, KeepEmpty}]`, `IncludeImagesActive`, `IncludeImagesCondition[{CategoryId, PropertyId, PropertyValue}]`, `ExportFormat`, `DataExportConfiguration.{DataExportDirName, DataExportFormat}` | Pro Mapping-Kontext ein Eintrag im Git-Stand mit eigener `bindingId`. Die Einträge sind die Quelle für den Quellkategorie-Index `x-dms-categories` und für die Zielauswahl. Der Server liest Template, Zielkategorie und Ablageoptionen über die gewählte Verknüpfung. |
| Schema-Feld | JSON-Pointer, Typ, Format, Pflicht, Mehrfach-/Gruppenwert, `x-dms-property`, Lese-/Schreibrichtung, Zuordnung zur Quell- und Zielkategorie | Bevorzugt stabile `uniqueId`, aufgelöst über `objdef`, Runtime-ID als repositorygebundener Rückfall. Bei verschiedenen Quell- und Zielproperties getrennte Richtungen in der Zuordnung speichern. |
| Ablage | Titel/Dateiname, Zielkategorie, Status, Bearbeitergruppe, Änderungsgrund, bestätigte Akten-/Dokument-ID | `dms_status`, `dms_editorgroup`, `dms_filename`, `dms_docId` sind konfigurierbare Altfragen. Import übernimmt ihre Funktion in den Ablagekontext. Kategorie, Status, berechtigte Gruppe und Versionsziel werden am Server validiert. |
| Serienbrief | Person/Organisation/Verteiler, `DocId`, `Row1..Row5`, `FormOfAddress`, Verteilerauflösung, Empfängerreihenfolge und Gesamt-/Einzelmodus | Empfänger als strukturierte Zeilen für den Render. Jeder Store erhält seine eigenen Metadaten und einen nachvollziehbaren Status. |

`x-dms-property` ersetzt das Matching per Display Name des Originals. Gemeinsame Wiederholzeilen paralleler Properties werden aus der **Slot-Position** zusammengesetzt. Lücken im Payload erhalten, bevor der DMS-Adapter die Werte serialisiert. `Dms-main` unterscheidet indexierte Slots im Modell vom REST-Verhalten, das sie standardmäßig verdichtet. Der Pilot muss Slot-Lücken und explizites Leeren auf dem tatsächlichen REST-Pfad überprüfen. Der Adapter darf die Gruppe bei fehlender verlustfreier Rückschreibung nicht stillschweigend verdichten.

Die Diagnose prüft Bindings gegen das Live-`objdef`. Für CI eignet sich ein bereinigtes `objdef` pro Zielumgebung mit den erwarteten Kategorien, `uniqueId`s, Typen und Limits. Dieselbe Prüfung meldet fehlende Properties, falsche Kardinalität und Unterschiede zwischen Staging und Produktion vor der Freigabe.

## 6. Speichern und Rückkehr ins Formular

1. **Auswahl und Prefill:** Kontext laden, Rechte und Kategorie prüfen, Verknüpfungen nach Kontextkategorie und Property-Filtern auswählen. DMS-Werte und benötigte Benutzerattribute typisiert in das Formular übernehmen. Eine als unattended konfigurierte Verknüpfung überspringt das Formular nur bei gültigem und vollständigem Payload.
2. **Validieren und rendern:** An der HTTP-Grenze Kontext und Steuerfelder prüfen. Den Payload gegen das Schema und die Zielkategorie prüfen, einschließlich Wertelisten und DMS-Pflichtfeldern. Server rendert mit Typst-CLI, Browser zeigt die typst.ts-Vorschau. Der Envelope enthält gemäß [Plattformkonzept](../../APP.md) `payload.json`, `schema.json`, `manifest.json`. Session, Rechte und interne Felder bleiben außerhalb des eingebetteten Payload.
3. **Neu ablegen:** Datei hochladen, mit `POST o2m` speichern und aus einer Akte `parentId` mitgeben, sofern deren DMS-Standardkategorie die gewählte Zielkategorie zulässt. Kann die Aktenkonfiguration die Zielkategorie überschreiben, zuerst in der gewählten Kategorie anlegen und dann verknüpfen. Bei vorhandener DMS-ID und fehlgeschlagener Verknüpfung nur den Link reparieren. Bei unklarer Antwort auf einen Schreibaufruf erst den Ausgang im DMS klären. Der DMS-Store dokumentiert `sourceProperties.uniqueTag` für Duplikatprüfung. Sein Verhalten und die Mapping-Voraussetzungen in der Kundenversion prüfen, bevor Wiederholungen damit automatisiert werden.
4. **Neue Version:** PDF und gespeicherte Basisrevision laden, Envelope validieren und in die aktuelle Template-Version migrieren. Für die Versionsablage wird die Verknüpfung anhand der Template-ID und der bestehenden Dokumentkategorie geprüft. Vor Update die Basisrevision mit der aktuellen DMS-Version vergleichen. Bei Abweichung `409` liefern, sonst geänderte Indexfelder gezielt übertragen. Eine atomare Revisionsbedingung ist im vorliegenden OpenAPI-Vertrag unbestätigt. Auch bei `2xx` die `responseDetails` auf ignorierte Änderungen prüfen. Einen erforderlichen Statuswechsel getrennt ausführen und einen Teilfehler mit der schon angelegten Version melden. [DMS-App-API – Rückmeldungen zum Mapping](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf#page=54)
5. **Interaktiv ablegen:** Über den DMS-Dialog bereitstellen, wenn der Kunde Indexwerte im DMS bestätigen muss oder die interaktive Ablage für seine Hooks benötigt. Die DMSApp-Doku schließt d.3-Validate-Hooks für den direkten `o2m`-Store und -Update aus. Vorabvalidierung prüft Properties. Hook-Wirkung im Dialog mit dem Kunden verifizieren. [DMS-App-API – Direktablage](https://help.d-velop.de/docs/api/documentations/en/dms-developer/2.15.0/pdf)
6. **Ergebnisse:** DMS-Objekt-ID, Version, Verknüpfung und Template-Commit protokollieren. Single-Store bleibt synchron. Massen-Renders laufen über `pg-boss`, mit explizitem Zustand pro Empfänger und geklärtem Ausgang vor Wiederholung eines DMS-Writes.

## 7. Cloud-Betrieb

Die Referenz-App ist **eine** Codebasis mit dem Schalter `HostingMode` (`OnPrem` | `Cloud`). Das gelieferte Archiv ist der On-Premises-Build (`Hosting.Selfhosted.exe`, `"HostingMode": "OnPrem"`). Der Cloud-Pfad ist vollständig in `Remote`, `Domain` und den d.velop-SDK-Assemblies enthalten. Belege: Dekompilat von `Startup`, `ClaimTransformationMiddleware`, `Dvelop.Sdk.TenantMiddleware`, `Dvelop.Pubs.Sdk.Attributes` (`Dv1HmacSha256SignatureEndpointFilter`) und `Dvelop.Sdk.WebApiExtensions` (`CalculateDv1HmacSha256Signature`). Beide Signaturverfahren sind lokal gegen die Testvektoren der d.velop-Doku nachgerechnet.

### 7.1 Betriebsmodi

| Aspekt | On-Premises | Cloud |
| :-- | :-- | :-- |
| Routing | HTTP-Gateway. Die Referenz-App registriert sich selbst (`HttpGatewayRegistrationService`, abschaltbar mit `NoGateWayReg`). | Approuter leitet nach dem ersten Pfadsegment. Endpunkt und App Secret werden im Cloud Center `my.d-velop.cloud` hinterlegt. Jeder Tenant hat eine eigene Subdomain unter `d-velop.cloud`. |
| Tenant-Header | `x-dv-tenant-id` ist immer `0`, keine Signatur. Ohne Header gelten Tenant `0` und `DEFAULT_SYSTEM_BASE_URI`. | `x-dv-tenant-id`, `x-dv-baseuri`, `x-dv-sig-1` an jedem Request |
| Basis-URL für eigene Links | `ClientBaseUri` | `SystemBaseUri` aus `x-dv-baseuri` (Import-Dialog, Callback-URLs) |
| Datenbank | Pro Repository in der Repo-Konfiguration. `DatabaseState` und `DatabaseMigration` gibt es nur On-Premises. | Eine gemeinsame DB aus der Config-Section `Database`, mandantengetrennt über `TmAutoTenantDbContext` |
| Config-Speicher | AppConfig `appconfig` je Tenant und Repository im jStore (`AppName = templatemanagement`) | Dieselbe AppConfig, gespeichert als `DatabaseKeyValueService` in der gemeinsamen DB |
| Vorlagenprodukt-Zugang | Kunden-Admin pflegt `TemplateSystem` in der Repo-Konfiguration | Betreiber pflegt ihn je Tenant (§7.4). `CloudConfigurationInOutService` überschreibt `TemplateSystem` beim Laden und blendet `Database` aus. |
| Kunden-Admin (Admin-Handbuch §1.3.2/§1.3.3) | Vorlagenprodukt, DB, Rollen, Fragen-Namen, Features | API-Key des Servicebenutzers, Admin-Gruppen, Fragen-Namen, Features. Der Servicebenutzer braucht Leserechte auf alle verknüpften Kategorien und bei deaktiviertem Importdialog auch Schreibrechte. |
| Features | alle | Datenexport und Serienbrief sind laut Benutzerhandbuch „nur On-Premises“ |

Verschlüsselt mit `ConfigEncryptionKey` werden `ApiKey`, `Database.Password` und `TemplateSystem.Password`, in der Cloud zusätzlich das Tenant-Passwort. Relevante Konfig-Keys der Referenz: `HostingMode`, `SIGNATURE_SECRET`, `DEFAULT_SYSTEM_BASE_URI`, `APP_NAME`, `BASE`, `ConfigEncryptionKey`, `TMTenantAdminIds` (Env-Präfix `DPS_`). [d.velop – Betriebsmodi](https://help.d-velop.de/dev/getting-started-cloud-on-premises-oder-hybrid) · [d.velop – Grundlagen, Approuter und Tenant-Header](https://help.d-velop.de/dev/getting-started-basics/) · [Lokales Admin-/User-Handbuch](dvelop.local/drive-download-20261209T194720Z-1-001.zip)

### 7.2 Tenant-Auflösung (`x-dv-sig-1`)

- Ist `x-dv-baseuri` oder `x-dv-tenant-id` gesetzt, ist `x-dv-sig-1` Pflicht. Fehlt die Signatur oder stimmt sie nicht, antwortet die App mit `403`. Fehlt das konfigurierte Secret, antwortet sie mit `500`.
- `x-dv-sig-1 = Base64(HMAC-SHA256(key = Base64Decode(AppSecret), msg = ASCII(<x-dv-baseuri><x-dv-tenant-id>)))`, ohne Trennzeichen. Die Referenz vergleicht in konstanter Zeit und akzeptiert weitere Schlüssel (`AdditionalSignatureSecretKeys`) für die Rotation des Secrets. Die d.velop-Richtlinie verlangt den Vergleich in konstanter Zeit ebenfalls.
- Der Testvektor der d.velop-Doku (`a12be5`, `https://header.example.com`, `Zjcf28p5…GUTQ=`) ergibt den erwarteten Wert nur mit **dekodiertem** Secret.
- `x-dv-tenant-id` ist lebenslang eindeutig und wird nicht neu vergeben. Aufrufe an andere d.velop-Apps gehen an `x-dv-baseuri`. Die Tenant-Header setzt dabei der Approuter.
- Designentscheidung: Eine Hono-Middleware prüft die Signatur und setzt Tenant und Basis-URL im Request-Kontext. Alle DMS- und Identityprovider-Aufrufe nutzen in der Cloud diese Basis-URL statt einer Env-Konfiguration.

[d.velop – Tenant-Header und Signatur](https://help.d-velop.de/dev/getting-started-basics/) · [d.velop – Security Guidelines](https://help.d-velop.de/dev/documentation/security-guidelines)

### 7.3 Lifecycle (`POST /{app}/dvelop-cloud-lifecycle-event`)

- **Body:** `{"type", "tenantId", "baseUri"}`. `baseUri` ist absolut und endet ohne Slash.
- **Signatur DV1-HMAC-SHA256:**
  - Header `x-dv-signature-algorithm: DV1-HMAC-SHA256`, `x-dv-signature-headers` (alphabetisch, kleingeschrieben, enthält sich selbst), `x-dv-signature-timestamp` (UTC, ISO 8601) und `Authorization: Bearer <hex>`.
  - Kanonischer String: `VERB\nPfad\nQuery\n<name:wert\n je Header>\nSHA256hex(Rohbody)`.
  - Signatur: `HMAC-SHA256(Base64Decode(AppSecret), SHA256hex(kanonischer String))` als Hex in Kleinbuchstaben.
  - Der Zeitstempel muss innerhalb von ±5 min liegen, sonst `403`. Fehlt der Algorithmus-Header, antwortet die Referenz mit `400`.
  - Der Hash läuft über den **Rohbody** inklusive abschließendem Newline. Der Hono-Handler muss die Bytes vor dem JSON-Parsing lesen.
- **Ereignisse in der Referenz:**

| `type` | Referenzverhalten | d.velop-Vorgabe |
| :-- | :-- | :-- |
| `subscribe`, `resubscribe` | Legt TenantInfo an, falls sie fehlt (idempotent), `200` | Kunde hat die App gebucht bzw. nimmt sie wieder auf. Ereignisse können mehrfach eintreffen. |
| `unsubscribe` | `204`, keine Datenänderung | App ist für den Kunden nicht mehr erreichbar. Kundendaten dürfen **nicht** gelöscht werden. |
| `endpointchanged` | `204` | Wird nur an den neuen Endpunkt gesendet |
| `purge` | Löscht die Tenant-Daten, `200` | Nach Ablauf der Karenzzeit alle Kundendaten löschen |
| unbekannt | `400` | — |

- Die Referenz vergleicht die Bearer-Signatur per String-Gleichheit. Wir übernehmen das nicht, sondern vergleichen mit `crypto.timingSafeEqual`.
- Testvektor der d.velop-Doku: App Secret `Rg9i…YdQ=`, Body mit Newline, Ergebnis `02783453…104c`. Die Nachrechnung stimmt. Ohne das Newline im Body weicht der Hash ab.

[d.velop – Cloud Center API](https://help.d-velop.de/dev/documentation/cloudcenter-app)

### 7.4 Tenant-Onboarding und Rollen

- `POST /tenantadmin/tenantconfig` mit `{TenantId, Type, Username, Password, BaseUrl}` und `GET /tenantadmin/tenantconfig/{TenantId}` gibt es nur in der Cloud. Die Daten landen als `CloudTenantConfiguration` (AppConfig `"setup"`, pro Tenant, Passwort verschlüsselt).
- Die Rolle `--tm-tenantadmin` erhält jeder Request, dessen Tenant in der Env-Liste `TMTenantAdminIds` steht, also der Tenant des Betreibers. `--tm-admin` und `--tm-user` kommen weiter aus `Roles.Administration` bzw. `Roles.Users` der Repo-Konfiguration.
- `CloudAvailabilityService` gibt die App für einen Tenant erst frei, wenn `TemplateSystem` vollständig ist (`Type ≠ None`, `Username`, `Password`, `BaseUrl`).
- Bei uns entfällt der Zugang zum Vorlagenprodukt. Designentscheidung: Das Tenant-Onboarding setzt stattdessen die Git-Quelle des Tenants (Repo-URL, Deploy Key, Branch). Das ersetzt `GIT_REPO_URL` aus der Env-Konfiguration der Einzelinstanz in [APP.md](../../APP.md).

### 7.5 Mandantentrennung und Plattformvorgaben

- **d.velop-Vorgaben:**
  - Ein mandantenfähiger HTTPS-Endpunkt bedient alle Tenants. Die Daten der Tenants sind strikt getrennt, vorgeschlagen sind Schema pro Tenant bzw. Key-Präfix.
  - Pflicht sind eine HTML-Oberfläche und HTTPS. TLS ≥ 1.2, die beiden Fassungen der Security Guidelines nennen 1.2/1.3 bzw. mindestens 1.2.
  - Das Gateway blockiert zustandsändernde Requests mit fremdem `Origin`. Redirects nur auf dieselbe Origin oder über eine Whitelist.
  - Backups werden mindestens täglich erstellt und bleiben nach der Kündigung 30 Tage erhalten.
- **Designentscheidung für unseren Stack:**
  - `tenantId` ist Pflichtschlüssel in Better-Auth-Organisationen, Audit-Log, `pg-boss`-Jobs und Git-Klonen.
  - Jobs speichern `tenantId` und `baseUri`.
  - `purge` löscht DB-Zeilen bzw. das Schema, offene Jobs, Klone und Tenant-Config.
  - Ob Schema pro Tenant oder Tenant-Spalte mit Row-Level Security, wird vor dem ersten Cloud-Tenant entschieden.

[d.velop – Grundlagen und Mandantentrennung](https://help.d-velop.de/dev/getting-started-basics/) · [d.velop – Security Guidelines](https://help.d-velop.de/dev/getting-started-security-guidelines)

### 7.6 Offen

- **Hosting des Vorlagenprodukts in der Cloud:** Weder die öffentliche Doku noch das Handbuch sagen, wer Xential oder SmartDocuments in der Cloud betreibt. Die Template-Management-Admin-Seiten für die Cloud sind auf help.d-velop.de nicht vorhanden. Belegt ist nur, dass der Betreiber `BaseUrl` je Tenant setzt.
- Dauer der Karenzzeit vor `purge` und die erwarteten Antwortcodes bzw. das Retry-Verhalten des Cloud Centers sind nicht dokumentiert.
- Im Hybridbetrieb stehen keine Tenant-Header zur Verfügung. Die DMS-Konfiguration läuft in der Cloud über die REST-API der DMSConfig-App statt über den d.3 admin.
- App-Freigabe im Cloud Center: Abhängigkeiten sind nach dem Release nur über einen d.velop Solutions Architect änderbar.

## 8. Abnahme und verbleibende Funktionsbereiche

- **Pilot:** Gateway und Silent SSO, lesende und schreibende Rollen, Anlage aus Akte und Dokument, mehrere Zielkategorien je Vorlage, gültige und ungültige Wertelisten, Pflichtfelder, PDF-Hauptdatei und Re-Edit als neue Version. Auch abgelaufene Session, fehlendes Envelope, veraltete Basisversion und „Datei gespeichert, Aktenlink fehlgeschlagen“ prüfen.
- **Funktionsparität je Kunde:** Für Bildfilter, Wiederholgruppen mit Lücken, unattended, interaktiven Import und Serienbriefe die jeweiligen Konfigurationen durchspielen. Wenn ein Folgeprozess den bisherigen Datei-Datenexport konsumiert, Zielpfad und Format aus der Alt-Konfiguration übernehmen oder diesen Bedarf als offen führen. Der PDF-Envelope ersetzt keinen bestehenden externen Consumer.
- **Zusätzliche Produktflächen:** Gremienintegration, externe Office-Ausgaben und Xential-/SmartDocuments-Callbacks in der Bestandsaufnahme markieren, wenn sie beim Kunden aktiv sind. Der erste Planungsstand verwendet eine On-Premises-Instanz pro Kunde. Die Cloud-Erweiterung beschreibt [Cloud-Betrieb](#7-cloud-betrieb). Die Extension-Registrierung erfolgt dort je Tenant.
