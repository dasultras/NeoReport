# Alfresco Community Edition

## Lokal ausprobieren

Du brauchst die [Voraussetzungen für NeoReport](../../README.md#entwicklung) und Docker Compose ab 2.24.4 für `!override`. Beim ersten Start lädt Docker die Images und baut die Alfresco Content App (ACA) mit der NeoReport-Erweiterung aus dem Quellcode. Plane dafür mehrere Minuten ein.

```sh
bun install
bun run dev:alfresco
```

1. Öffne [Alfresco](http://localhost:8080/) und melde dich mit `writer` und dem Passwort `writer` an. Gehe zu **Depot → NeoReport → Example GmbH**.
2. Wähle **Erstellen → Mit NeoReport erstellen**. Im neuen Tab bestätigst du beim ersten Aufruf **Mit Single Sign-on anmelden**. Keycloak übernimmt die bestehende Anmeldung. Nutze für alle Links den Hostnamen `localhost`.
3. Öffne die Vorlage **Rechnung**. Prüfe den Kunden `Example GmbH`, die Kundennummer `K-1001` und die Kostenstelle `1000`. Ergänze die Adresse, die Rechnungsdaten und eine Position. Klicke auf **In Alfresco ablegen**.
4. Über **Im DMS öffnen** gelangst du zum PDF im Viewer. Wähle **In NeoReport bearbeiten**, ändere eine Position und klicke auf **Als neue Version ablegen**. Alfresco behält die frühere Fassung am selben Dokument.
5. Markierst du einen Ordner oder ein NeoReport-Dokument in der Liste, findest du die passende Aktion auch in der Toolbar und im Kontextmenü. Die Liste in einem bereits offenen Tab musst du nach der Ablage gegebenenfalls neu laden.

Teste die Leserechte in einem privaten Browserfenster mit `reader` und dem Passwort `reader`. In der Kundenakte darf dieses Konto Dokumente lesen. Die Schreibaktionen fehlen. Auch die API prüft beim Speichern die Berechtigungen in Alfresco.

### Betrieb und Tests

`bun run dev:alfresco` startet [Compose](../../dev/alfresco/compose.yml), baut die Web-App und startet [NeoReport](http://localhost:3050/) mit einer temporären Kopie der Demo-Vorlagen. Für die Vorbefüllung startest du in ACA. Nur die Rechnung hat in der Demo ein Feldmapping.

Für den Browser-Test lässt du den Prozess laufen und führst in einem zweiten Terminal `bun run test:alfresco` aus. Bei der ersten Verwendung installiert `bunx playwright install chromium` den benötigten Browser.

Mit Strg+C stoppst du NeoReport. `docker compose -f dev/alfresco/compose.yml down` beendet die Container und erhält die Daten in den Volumes. Um nur die Dienste samt ACA zu starten, nutze `docker compose -f dev/alfresco/compose.yml up --build -d --wait`.

Die lokale Demo nutzt ACS Community 25.2.0 mit Solr, Keycloak auf Port 8180 und getrennten PostgreSQL-Datenbanken für ACS und NeoReport. Das Provisioning richtet die Benutzer und die Kundenakte mit den Rollen `Collaborator` und `Consumer` ein. Die Demo-Zugangsdaten sind öffentlich und nur für lokale Tests gedacht. Share, Office-Konvertierung, Events und Stapelverarbeitung gehören nicht zu diesem interaktiven Ablauf.

### Eigene Vorlagen und Zugriff

Konfiguriere `DMS_ADAPTER=alfresco`, `ALFRESCO_URL` für das Repository einschließlich `/alfresco` und `ALFRESCO_APP_URL` für ACA. NeoReport und ACA verwenden denselben OIDC Provider. Das Repository muss die Access Tokens der Benutzer akzeptieren. Die API greift mit dem Token des angemeldeten Benutzers auf das Repository zu.

NeoReport speichert die Quelle als `nr:templateRepoId` und die stabile Vorlagen-ID als `nr:templateId`. Beim Bearbeiten müssen beide Werte mit dem PDF übereinstimmen. Die Vorlage muss für die Person freigegeben sein. Die Schreibrechte am Ziel prüft Alfresco. Das Demo-Setup ordnet beide Testkonten über ihre festen Keycloak-IDs der lokalen Gruppe „Alfresco-Demo“ zu.

Das [Content Model](../../dev/alfresco/model.xml) legt die Felder für Kundenordner und verwaltete PDFs fest. Ordne im Vorlagenschema über `x-dms-property` die passenden Felder zu. Die Demo verwendet `nr:customer`, `nr:customerNumber`, `nr:costCenter`, `nr:invoiceNumber` und `nr:invoiceDate`. NeoReport setzt `nr:templateId` und `nr:renderId` selbst. Beim Bearbeiten liest NeoReport die Formulardaten aus dem PDF der geöffneten Version und ergänzt interne Felder wie die Kostenstelle aus Alfresco.

Vor dem Speichern einer neuen Version sperrt NeoReport das Dokument kurz und vergleicht die Versionsnummer mit dem Stand beim Öffnen. Bei einem Konflikt kannst du deine Eingaben als PDF sichern. Öffne danach die aktuelle Version in ACA.

Alfresco speichert das PDF und die Metadaten einer neuen Version in zwei Schritten. Der historische Versionsstand kann deshalb die bisherigen Metadaten enthalten. Scheitert der zweite Schritt, weist NeoReport auf das bereits gespeicherte PDF hin. Prüfe dann die Eigenschaften und die Sperre am Dokument.

## Referenzanalyse für ACS 26.x

Die folgende Analyse beschreibt auch Funktionen und Dienste außerhalb der lokalen Demo.

Alfresco Content Services (ACS) Community Edition bietet mit dem Haupt-Repository `Alfresco/alfresco-community-repo` (LGPL-3.0) und den zugehörigen Ökosystem-Projekten eine offene ECM-Referenzarchitektur, die sich für unser Git-basiertes Typst-Template-Management über vier kombinierbare Säulen erschließt: die **V1 Public REST API** als primäre Datenschnittstelle, das **OIDC-fähige `identity-service`-Subsystem** für passives Benutzer-SSO, das deklarative **Extensibility-Framework der Alfresco Content App (ACA)** für Kontextmenü- und `[Neu]`-Einstiegspunkte sowie **CloudEvents 1.0 über Apache ActiveMQ (`repo.event2`)** für ereignisgesteuerte Abläufe ([repo], [alfresco-org], [oidc-props], [event-model]).

Für die Planung unserer eigenen Datenstruktur und des Adapter-Vertrags ergeben sich aus dem Alfresco-Datenmodell fünf zentrale Konsequenzen. Erstens besteht ein Alfresco-Knoten niemals nur aus einer flachen Dokumentenklasse mit Schlüssel-Wert-Paaren, sondern aus genau **einem** Typ (`nodeType`) und beliebig vielen dynamischen **Aspects** (`aspectNames`), deren Properties mit Namespace-Präfixen (`QName`) adressiert werden ([content-models], [type-vs-aspect]). Zweitens ist ein gemeinsames Update von Binärdatei (PDF/A-3b) und Metadaten auf bestehenden Dokumenten über die REST API v1 **nicht atomar** (zwei getrennte `PUT`-Aufrufe), während die Neuanlage per `multipart/form-data` in einem Request erfolgt ([nodes-ref], [overwrite-issue], [rest-part4], [nodes-api-ts]). Drittens ersetzt das Feld `aspectNames` bei `PUT /nodes/{nodeId}` die gesamte bestehende Aspect-Liste des Knotens, was zwingend ein Read-Modify-Write-Muster erfordert ([nodes-ref], [nodes-api-ts]). Viertens stellt der mehrsprachige Datentyp `d:mltext` in Verbindung mit `sys:locale` eine häufige Such- und Anzeige-Falle dar, die bei strukturierten Indexfeldern vermieden werden muss ([tmdq-mltext], [mltext-solr], [mltext-pitfall]). Fünftens lassen sich in ACA zwar bestehende Aktionen per JSON-Manifest (`assets/plugins/*.plugin.json`) konfigurieren, eigene Effects, Evaluatoren oder Ansichten müssen jedoch über `provideApplicationExtensions()` zur Build-Zeit in das Angular-Frontend-Bundle eingebunden werden ([aca-issue-4393], [aca-lab], [aca-guide]).

Der recherchierte Stand bezieht sich auf die ACS-Community-Generation **26.x** — von 26.1 (März 2026) und 26.2 (GA vom 30. Juli 2026) bis zur im Dezember 2026 in der Hyland-Wissensdatenbank als aktuell geführten 26.3-Linie — mit dem Wechsel auf Java 21, authentifiziertes ActiveMQ 6.x und der Ablösung von Apache Solr durch `alfresco-community-search` auf OpenSearch/Elasticsearch ([acs-deploy], [rn-26-2-date], [rn-index], [rn-26-1], [community-search]). Wo einzelne OpenAPI-Detailpfade in den öffentlich ausgewerteten Quellen nicht im Volltext vorlagen — konkret die exakten Routen innerhalb von `alfresco-model.yaml`, die Endpunkt-Pfade für die in den ACS-7.4-Hinweisen erwähnte Folder-Rules-Pflege sowie herstellerspezifische `errorKey`-Strings bei HTTP 422 — ist dies explizit als offener Prüfpunkt gegen eine laufende `/api-explorer`-Instanz ausgewiesen ([openapi-list], [rest-part6], [rn-7-4], [api-explorer-web]).

## 1. Repository-Architektur, Ökosystem und Community-vs.-Enterprise-Abgrenzung

Das Kern-Repository `Alfresco/alfresco-community-repo` (LGPL-3.0, aktueller `master`-Entwicklungszweig `27.1.0.13-SNAPSHOT`) ist als modulares Maven-Projekt organisiert, dessen veröffentlichte Artefakte über das öffentliche Hyland-Maven-Repository (`https://artifacts.hyland.dev/public/alfresco-public/maven/`) bezogen werden ([repo], [alfresco-org]). Für Integrationsanalysen sind vier Module maßgeblich: `core` liefert Basisklassen und Hilfsdienste, `data-model` implementiert das Content-Model-Dictionary, die Datentyp-Definitionen sowie die Schnittstellen für Repository und Suche, `repository` kapselt die Persistenzschicht (DAOs, SQL-Skripte, Service-Implementierungen und `repository.properties`), und `remote-api` stellt das gesamte HTTP-REST-Framework, die WebScripts inklusive der **V1 Public REST APIs** sowie die **OpenCMIS-Implementierung** bereit ([repo], [repo-props]). Ergänzt wird die Codebasis durch `mmt` (Module Management Tool) für die Paketierung von AMP-Erweiterungen ([repo-ci]).

Für eine vollständige Integrationsplanung genügt der Blick in `alfresco-community-repo` allein nicht, da OpenAPI-Verträge, Benutzeroberflächen, Event-Modelle und Suchindexierung in separaten offiziellen Repositories gepflegt werden ([event-model], [alfresco-org], [acs-packaging], [api-explorer-repo]):

| Repository (`github.com/Alfresco/...`)                  | Stack / Lizenz (sofern belegt)                                                     | Rolle für die Integration                                                                                                                                                | Relevanter Stand (2025/2026)                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `alfresco-community-repo`                               | Java 21 / LGPL-3.0 ([alfresco-org], [rn-26-1])                                     | Repository-Kern, Data Model, REST API v1, OpenCMIS, `repo.event2` ([repo], [repo-props])                                                                                 | ACS 26.1 / 26.2 / 26.3 (`master`: 27.x Snapshot) ([repo], [rn-index])                                                      |
| `rest-api-explorer`                                     | Swagger 2.0 / WAR & Docker ([api-explorer-repo], [search-yaml])                    | Quelle der OpenAPI-YAML-Definitionen (`src/main/webapp/definitions/*.yaml`) und interaktiver API-Explorer (`/api-explorer`) ([api-explorer-repo], [core-yaml], [rn-7-3]) | Direkt im Community-Docker-Image integriert ([rn-7-3])                                                                     |
| `alfresco-content-app` (ACA)                            | TypeScript, Angular 19/20 / LGPL-3.0 ([alfresco-org], [aca-releases], [rn-25-3])   | Moderne Standard-Dokumenten-UI mit deklarativem Extensibility-Framework (`app.extensions.json`, `*.plugin.json`) ([aca-guide], [aca-ext-docs], [pristy-26])              | Releases 7.2 bis 9.0 (2025/2026) ([aca-releases], [rn-25-3])                                                               |
| `alfresco-ng2-components` (ADF)                         | TypeScript / Apache-2.0 ([alfresco-org])                                           | UI-Komponenten und neue Heimat von `@alfresco/js-api` ([alfresco-org], [js-api-migrated])                                                                                | Eigenständiges Repo `alfresco-js-api` am 11.06.2025 archiviert und hierher migriert ([js-api-archived], [js-api-migrated]) |
| `alfresco-community-share`                              | Java, Surf (`share.war`) ([share-repo])                                            | Klassische Share-Oberfläche; laut Hyland-Forum-Diskussion strategisch abgelöst, offizielles Support-EOL noch nicht finalisiert ([share-eol])                             | Weiterhin als `26.1.0`+ ausgeliefert ([rn-26-1])                                                                           |
| `alfresco-community-search`                             | Java 17, Spring Boot / LGPL-3.0 ([alfresco-org], [community-search], [issue-4587]) | Batch-Indexer für Elasticsearch/OpenSearch per Read-Only-JDBC (ersetzt Apache Solr ab ACS 26.2) ([community-search])                                                     | Ersetzt das abgesetzte Solr 6 (`alfresco-search-services`) ([community-search], [pristy-search])                           |
| `acs-event-model` & `alfresco-java-sdk`                 | Java 17+ / LGPL-3.0 bzw. Apache-2.0 ([alfresco-org], [java-sdk])                   | CloudEvents-1.0-Datenmodell (`RepoEvent`) und Out-of-Process-SDK (REST + ActiveMQ-Events) ([event-model], [java-sdk])                                                    | Out-of-Process Event SDK 7.2 / 7.3 ([rn-26-1], [supported-platforms])                                                      |
| `acs-community-packaging` & `alfresco-docker-installer` | Maven, Docker / Yeoman ([acs-packaging], [docker-installer], [search-guide])       | Packaging von Docker-Images (`alfresco/alfresco-content-repository-community`) und lokalen Compose-Stacks ([acs-packaging], [docker-installer])                          | Compose-Stack laut Hersteller nur für Dev/Test (13–16 GB RAM) ([search-guide], [compose-prod-warn], [agorum-ram])          |
| `alfresco-sdk`                                          | Java, Maven ([inprocess-sdk])                                                      | In-Process-SDK für AMP-Module (Repository- & Share-Erweiterungen) ([inprocess-sdk])                                                                                      | SDK 4.17.0 (Nov. 2026) ([inprocess-sdk])                                                                                   |

Die **26.x-Generation** bringt gegenüber den älteren 7.x-, 23.x- und 25.x-Releases wesentliche Architekturänderungen mit sich. Ab **ACS 26.1** (März 2026) laufen Repository und Share auf **Java 21** (während Begleitdienste wie ActiveMQ 6.2.x und der Such-Indexer weiterhin auf Java 17 basieren), die Referenz-Compose-Stacks aktivieren standardmäßig Authentifizierung für Apache ActiveMQ 6.x, und der ältere Event-Mechanismus v1 ist zugunsten des v2-Event-Modells (`repo.event2`) per Default abgeschaltet ([acs-deploy], [rn-26-1], [issue-4587]). Während Solr in der Enterprise Edition bereits mit 26.1 entfernt wurde, ließ Community 26.1 Apache Solr (`alfresco-search-services-2.0.18`) noch zu, bevor **ACS 26.2** (30. Juli 2026) den Solr-Support editionsübergreifend beendete ([rn-26-2-date], [rn-26-1], [pristy-26]). Community-Installationen nutzen seitdem dasselbe `elasticsearch`-Suchsubsystem wie die Enterprise Edition, werden jedoch über den leichtgewichtigen Batch-Indexer `alfresco-community-search` gefüttert, der periodisch per Read-Only-JDBC aus der Repository-Datenbank liest und Text-Extraktionen über `/service/api/solr/textContent` per Shared Secret anfordert ([community-search], [search-guide]). Für Open-Source-Compliance-Prüfungen ist dabei ein wichtiger Verlauf zu dokumentieren: Nach Darstellung von Ökosystem-Anbietern wie Pristy/Jeci wiesen die 26.2-Release-Notes zunächst sowohl den Control Center (`/admin`) als auch den Such-Connector als geschlossene Binärpakete aus, was zur Entwicklung des freien Solr-9-Forks _Pristy Search Service_ führte ([pristy-26], [pristy-search]); inzwischen ist der Batch-Indexer jedoch als `Alfresco/alfresco-community-search` unter LGPL-3.0 auf GitHub veröffentlicht ([alfresco-org], [community-search]). Operativ ist bei Container-Tests Ende 2026 zudem Issue #4587 zu beachten, wonach stichprobenartig untersuchte Community-Images der 23.x- und 26.x-Linie noch Java-Runtimes (17.0.12 bzw. 21.0.9) vor dem Patch für CVE-2026-114938 enthielten; in Test- und Produktivumgebungen sind Image-Digests daher explizit zu prüfen oder vorübergehend `JAVA_TOOL_OPTIONS="-XX:-UseBASE64Intrinsics"` zu setzen ([issue-4587]).

### Integrationsarchitektur (Typst App-Service & Alfresco Community 26.x)

```mermaid
flowchart LR
  IdP["Gemeinsamer OIDC Identity Provider<br/>(Keycloak / Entra ID / generischer OIDC-IdP)"]

  subgraph Alfresco["Alfresco Community 26.x"]
    ACA["Alfresco Content App (ACA)<br/>Kontextmenü- & [New]-Plugin"]
    Repo["ACS Repository (Java 21)<br/>REST API v1 & identity-service"]
    AMQ["Apache ActiveMQ 6.x<br/>amqp:topic:alfresco.repo.event2"]
  end

  subgraph TypstApp["Typst App-Service (Bun + Hono)"]
    UI["Formular-UI (RJSF + typst.ts)<br/>& Better Auth"]
    Adapter["packages/adapter-alfresco<br/>Synchroner REST-Client"]
    Queue["pg-boss (PostgreSQL)<br/>Massen-Renders & Events"]
  end

  IdP -. "OIDC SSO / JWT Bearer" .-> ACA
  IdP -. "OIDC SSO / JWT Bearer" .-> UI
  IdP -. "JWKS / Token-Validierung" .-> Repo

  ACA -- "Start im User-Kontext<br/>(nodeId / Ordner-ID)" --> UI
  UI -- "Render PDF/A-3b & Save" --> Adapter
  Adapter -- "Synchron: REST API v1<br/>(Authorization: Bearer)" --> Repo
  Repo -- "CloudEvents 1.0 JSON" --> AMQ
  AMQ -- "AMQP-Consumer (Auth Pflicht)" --> Queue
```

Da Alfresco Community und Alfresco Content Services Enterprise dieselbe Repository- und Remote-API-Codebasis teilen, bergen Dokumentationen das Risiko, Enterprise-exklusive Funktionen versehentlich vorauszusetzen ([repo]). Für einen Adapter-Vertrag, der gegen Community 26.x und Enterprise gleichermaßen tragfähig bleibt, ist eine präzise Abgrenzung erforderlich:

| Funktionsbereich                       | Alfresco Community Edition (26.x)                                                                                                                                                                    | Alfresco Enterprise Edition                                                                                                                  | Auswirkung auf unseren Adapter-Vertrag                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **V1 Public REST API & CMIS 1.1**      | Vollständig enthalten (`remote-api`, OpenCMIS) ([repo], [rest-guide])                                                                                                                                | Identische Kern-APIs plus Enterprise-Zusatzendpunkte ([rn-7-1])                                                                              | Sicheres, gemeinsames Fundament für den Core-Vertrag                                        |
| **OIDC / SSO (`identity-service`)**    | Enthalten (Keycloak & generische OIDC-IdPs ab ACS 23.2; in Community-CI gegen Keycloak & Auth0 getestet) ([oidc-props], [repo-ci])                                                                   | Identisch, ergänzt um kommerzielle Zusatzintegrationen ([oidc-props])                                                                        | Silent SSO per Bearer-Token ist editionsunabhängig planbar                                  |
| **Dokumenten-UI**                      | Alfresco Content App (ACA, LGPL-3.0) & Share ([alfresco-org], [pristy-26], [share-repo])                                                                                                             | Alfresco Digital Workspace (ADW, laut Anbietervergleich nicht Open Source) auf gleicher ADF-Basis ([aca-guide], [pristy-ent])                | ACA-Plugin-Architektur (`@alfresco/adf-extensions`) ist zu ADW kompatibel ([aca-guide])     |
| **Suche & Indexierung**                | `alfresco-community-search` (OpenSearch/Elasticsearch per **JDBC-Batch-Polling** im Zeitfenster) ([community-search])                                                                                | Alfresco Search Enterprise (Event-basiertes **Live-Indexing** per ActiveMQ/Camel, AWS IAM) ([community-search])                              | Suche nie direkt nach Upload als synchron konsistent annehmen; Node-IDs direkt speichern    |
| **Deep Paging (`searchAfterToken`)**   | **Nicht verfügbar** (nur `skipCount` / `maxItems`) ([search-yaml])                                                                                                                                   | Verfügbar in `POST /search` ([search-yaml])                                                                                                  | Paging-Abstraktion darf nicht auf `searchAfterToken` aufbauen                               |
| **Direct Access URLs (S3 Pre-Signed)** | **Nicht verfügbar** ([rn-7-1])                                                                                                                                                                       | Verfügbar (`POST .../request-direct-access-url` mit S3-Store) ([rn-7-1])                                                                     | Binär-Download stets über `GET /nodes/{nodeId}/content` streamen                            |
| **Search SQL API (Insight Engine)**    | **Nicht verfügbar** ([pristy-search], [search-sql-yaml])                                                                                                                                             | Verfügbar (`/search/versions/1/sql`) ([search-sql-yaml])                                                                                     | Nur AFTS / CMIS-QL verwenden                                                                |
| **Events & Event Gateway**             | `repo.event2` über ActiveMQ 6.x aktiv; Event Gateway in Community laut Archiv-Doku historisch mit Single-Topic (`alfresco.events.allEvents`) ([rn-26-1], [repo-props], [rn-7-1], [event-gw-archive]) | Vollständiges Event Gateway mit Multi-Topic-Routing & Subscription-Management ([java-sdk], [event-gw-client])                                | Direkten AMQP-Consumer auf `alfresco.repo.event2` als kleinsten gemeinsamen Nenner vorsehen |
| **Transform Service / Cluster / Sync** | Lokaler Transform Core AIO; kein offiziell supporteter Cluster oder Desktop Sync (laut Anbietervergleich) ([rn-26-1], [pristy-ent])                                                                  | Skalierbarer ATS (Enterprise-only), Cluster-Support, Sync Service, M365-Konnektoren, Governance-Module ([pristy-ent], [supported-platforms]) | Für unsere PDF/A-3b-Erzeugung unkritisch, da Typst serverseitig rendert (`APP.md`)          |

Die wichtigste praktische Konsequenz dieser Gegenüberstellung liegt in der Suchkonsistenz: Weil der Community-Indexer die Datenbank im festen Intervall (`fixed-delay loop`) pollt statt Live-Events auszuwerten, erscheint ein neu angelegtes PDF/A-3b erst verzögert in Volltext- oder Metadatensuchen ([community-search]). Ein Adapter darf nach `POST /nodes/{parentId}/children` deshalb niemals per Suchabfrage prüfen, ob ein Dokument angelegt wurde, sondern muss konsequent mit der synchron zurückgegebenen `nodeId` (UUID) oder direkten Pfad- bzw. Kind-Abfragen (`GET /nodes/{nodeId}`) weiterarbeiten ([core-yaml], [nodes-java]).

## 2. Mögliche Integrationsarten und Architektur-Muster

Anders als monolithische DMS-Systeme unterstützt Alfresco fünf technisch sehr unterschiedliche Integrationswege, die sich nach Kopplungsgrad, Protokollstandard und Richtung (synchroner Datenzugriff, UI-Einstiegspunkt, asynchrone Ereignisverarbeitung) staffeln ([repo], [aca-guide], [java-sdk], [rest-guide]). Für unser Adapter-Pattern (`packages/adapter-*`) ist maßgeblich, welche Kombination die drei Kernanforderungen aus `README.md` — Start aus dem DMS-Kontext, synchrones Zurückspeichern im Benutzerkontext und optionaler Event-Eingang in `pg-boss` — mit minimalem Eingriff in die Kunden-Installation abdeckt:

| Integrationsart                 | Rolle                         | Protokoll & Basis                                                                                                     | Auth & OIDC                                                                                                 | Daten & Aspects                                                                                                                                  | UI / Events                                                                        | Bewertung & Kopplung                                                              |
| ------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **REST API v1**                 | Datenzugriff & CRUD           | HTTP / JSON & `multipart/form-data` (`/alfresco/api/-default-/public/alfresco/versions/1`) ([core-yaml])              | Voll unterstützt (OIDC/JWT ab 23.2, Basic Auth & Tickets) ([oidc-props], [tickets-doc])                     | Vollständig (Nodes, Properties, Aspects, Assocs, Lock/Unlock, `majorVersion`) ([nodes-java], [nodes-ref])                                        | Pull-API (kein UI/Push); Community 26.x voll unterstützt                           | **Empfohlen** — Lose Kopplung, bevorzugte Remote-Schnittstelle ([rest-guide])     |
| **ACA UI-Extension**            | Kontextmenü & UI-Start        | Angular / ADF Plugin-System (`app.extensions.json`, `*.plugin.json`) ([aca-ext-docs], [aca-guide])                    | Voll unterstützt (`content-services.auth`, ADF-Interceptor) ([aca-guide])                                   | Indirekt (`$(context.selection.first.entry)`, REST via ADF) ([aca-guide])                                                                        | Kontextmenü, `[New]`, Toolbar, Viewer, Navbar, Sidebar ([aca-schema], [aca-lab])   | **Empfohlen** — Lose UI-Kopplung, Zukunftsweg gegenüber Share ([share-eol])       |
| **ActiveMQ CloudEvents**        | Webhook-Ersatz / Events       | AMQP / JMS · CloudEvents 1.0 JSON (`amqp:topic:alfresco.repo.event2`) ([repo-props], [event-model])                   | Broker-Auth (ActiveMQ-Credentials Pflicht ab 26.1; Event SDK unterstützt OAuth2) ([acs-deploy], [java-sdk]) | Vollständig (`NodeResource` inkl. `properties`, `aspectNames`, `resourceBefore`) ([event-model])                                                 | Push-Events (`node.Created/Updated/Deleted`, `assoc.*`, `audit.*`) ([event-model]) | **Empfohlen** — Lose, asynchrone Kopplung für `pg-boss`                           |
| **CMIS 1.1 Browser Binding**    | Standard-Protokoll / Fallback | HTTP / JSON & `multipart/form-data` (`/alfresco/api/-default-/public/cmis/versions/1.1/browser`) ([cmis-browser])     | Basic Auth & Repo-SSO (OIDC Bearer); kein natives Ticket-Schema ([cmis-browser], [oidc-bearer])             | Eingeschränkt (`cmis:secondaryObjectTypeIds` mit `P:`-Präfix; `checkOut`/`checkIn`, `append`) ([cmis-aspects], [cmis-overview], [cmis-prefixes]) | Pull-API (OpenCMIS in `remote-api`) ([repo])                                       | **Fallback** — Geringe Kopplung; nur für PWC-Check-out / Append relevant          |
| **In-Process AMP / WebScripts** | Repo-Erweiterung (Legacy)     | Java JAR / AMP im Tomcat-WAR (`NodeServicePolicies`, WebScripts, SDK 4.17.0) ([inprocess-sdk], [policies-postcommit]) | Repo-intern (kein entkoppelter OIDC-Adapter)                                                                | Direkter interner Java-Service-Zugriff & Policy-Hooks                                                                                            | Synchrone Policy-Hooks / Post-Commit via Action Service ([policies-postcommit])    | **Vermeiden** — Sehr hohe Kopplung, Java-21-/Upgrade-Risiko ([rn-26-1], [rn-7-2]) |

### 2.1 Out-of-Process REST API v1 (Primärer Integrationsweg)

Alfresco benennt die **V1 Public REST API** offiziell als bevorzugte Schnittstelle für alle Remote-Integrationen über On-Premises-, Container- und Cloud-Umgebungen hinweg ([rest-guide]). Sie bündelt nahezu die gesamte Repository-Funktionalität in einheitlichen JSON-Hüllen (`{"entry": ...}` bzw. `{"list": {"pagination": ..., "entries": [...]}}`), unterstützt `multipart/form-data`-Uploads inklusive Custom-Properties, feingranulare `include`- und `fields`-Projektionen sowie native OIDC-Bearer-Authentifizierung ([nodes-ref], [core-yaml], [err-401], [oidc-bearer], [rest-part5]). Da die OpenAPI-Definitionen (`alfresco-core.yaml`, `alfresco-search.yaml`, `alfresco-auth.yaml` u. a.) als Swagger-2.0-YAML gepflegt werden, lassen sich daraus typsichere Clients generieren ([openapi-list], [search-yaml]). Ein wesentlicher Ökosystem-Hinweis für unseren Bun-/TypeScript-Stack betrifft die Client-Bibliothek: Das bisherige eigenständige Repository `Alfresco/alfresco-js-api` wurde am **11. Juni 2025 archiviert** und in das Angular-Monorepo `Alfresco/alfresco-ng2-components` überführt ([js-api-archived], [js-api-migrated]). Für einen schlanken Bun/Hono-Adapter empfiehlt sich deshalb kein schwergewichtiges Angular-Ökosystem-Paket, sondern ein direkter, gegen die offiziellen YAML-Definitionen typisierter `fetch`-Client (`APP.md`, [core-yaml]).

### 2.2 CMIS 1.1 Browser Binding (JSON) und AtomPub (XML)

Über die im Modul `remote-api` integrierte OpenCMIS-Schicht stellt Alfresco Community den herstellerneutralen OASIS-Standard **CMIS 1.1** bereit — als XML-basiertes AtomPub-Binding sowie als JSON-basiertes **Browser Binding** unter `/alfresco/api/-default-/public/cmis/versions/1.1/browser` ([repo], [cmis-overview], [cmis-browser]). Die technische Stärke von CMIS 1.1 liegt in zwei Fähigkeiten, die in der REST API v1 historisch schwächer ausgeprägt waren: erstens im standardisierten **Private-Working-Copy-(PWC-)Lebenszyklus** (`checkOut` erzeugt eine gesperrte Arbeitskopie, `checkIn` schreibt sie als neue Version zurück, das Löschen der PWC bricht den Vorgang ab) ([cmis-browser], [cmis-spec]), zweitens im **Append-Parameter** zum stückweisen Anhängen großer Binärinhalte ([cmis-overview]). Alfresco bildet seine Custom Types in CMIS 1.1 über Typ-Präfixe ab (etwa `D:slo:mdocument` für Dokumenttypen) und seine Aspects über das mehrwertige CMIS-1.1-Feld `cmis:secondaryObjectTypeIds` mit dem Präfix `P:` (etwa `P:slo:documentProperties`) ([cmis-aspects], [cmis-prefixes]).

Für unseren Anwendungsfall überwiegen dennoch die Nachteile von CMIS 1.1 als Haupt-API: Schreiboperationen erfolgen umständlich als `multipart/form-data`-Formularfelder mit indizierten `propertyId`/`propertyValue`-Paaren und `cmisaction`-Parametern; Alfresco-spezifische Konzepte wie Sites, `allowableOperations`, Trashcan, Kategorien oder Benutzerprofile fehlen in der Standard-Abstraktion ([cmis-browser]). CMIS 1.1 taugt daher nicht als Ersatz für die REST API v1, wohl aber als gezielte Referenz für standardisierte Check-out/Check-in-Semantik.

### 2.3 UI-Integration und Kontextmenü-Extensions: ACA vs. Share

Um unsere Typst-Formular-UI direkt aus dem DMS-Kontext heraus zu starten — entweder zum **Neuerstellen** eines Dokuments in einer geöffneten Akte oder zum **Round-Trip-Bearbeiten** eines bestehenden PDF/A-3b — besitzt die moderne **Alfresco Content App (ACA)** ein deklaratives Erweiterungssystem (`@alfresco/adf-extensions`) ([aca-guide], [aca-ext-docs]). Erweiterungen werden über eine JSON-Manifest-Datei (`*.plugin.json`, referenziert aus `app.extensions.json`) sowie ein schlankes Angular-Standalone-Modul (`provideExtensions`, `provideExtensionConfig`, `provideEffects`) eingebunden ([aca-lab], [aca-guide], [aca-ext-docs]).

Die im `extension.schema.json` und in der ACA-Dokumentation definierten Extension-Points decken unsere Start-Szenarien vollständig ab ([aca-lab], [aca-guide], [aca-ext-docs], [aca-schema]). Über `features.create` (das `[New]`-Menü eines Ordners) lässt sich der Eintrag _„Neues Typst-Dokument erstellen“_ einhängen und über den Navigation-Evaluator `app.navigation.folder.canCreate` an die Schreibberechtigung des aktuellen Ordners koppeln ([aca-schema], [aca-evaluators]). Über `features.contextMenu`, `features.toolbar` und `features.viewer.toolbarActions` erscheint beim Rechtsklick auf eine Datei, in der Werkzeugleiste oder direkt im Datei-Viewer die Aktion _„Mit Typst-Vorlage bearbeiten“_, gesteuert durch eingebaute Evaluatoren wie `app.selection.file`, `app.selection.first.canUpdate` und `!app.navigation.isTrashcan` ([aca-lab], [aca-ext-docs], [aca-schema], [aca-evaluators]). Während die Alfresco-Process-Automation-/ADW-Modellierungsschicht hierfür fertige Property-Evaluatoren wie `selection.files.aspect` oder `selection.files.type` dokumentiert ([aca-evaluators]), lässt sich in ACA Community exakt dieselbe Sichtbarkeitsprüfung (etwa auf einen eigenen Marker-Aspect `typst:managed`) mit einem wenigen Zeilen langen synchronen Custom-Evaluator auf `RuleContext` über `provideExtensions({ evaluators: { ... } })` registrieren ([aca-guide], [aca-reg], [aca-custom-rule]). Ergänzend erlauben `routes`, `navbar` und `sidebar.tabs` sowohl das Öffnen unseres App-Service in einem neuen Browser-Tab (per NgRx-Effect) als auch eine eingebettete Route innerhalb von ACA (abgesichert durch `"auth": ["content-services.auth"]`) oder ein Metadaten-Seitenpanel mit `@Input() node: NodeEntry` ([aca-guide], [aca-schema]).

Eine minimale ACA-Plugin-Konfiguration für den Kontextmenü- und Toolbar-Start verbindet `actions` (mit dem Kontext-Ausdruck `"payload": "$(context.selection.first.entry)"`), `features` und einen zugehörigen NgRx-Effect, der `nodeId` und Kontextparameter an unsere Web-UI weitergibt ([aca-lab], [aca-guide]):

```json
{
  "$id": "typst-template-ext",
  "$version": "1.0.0",
  "$name": "Typst Template Integration",
  "actions": [
    {
      "id": "typst.edit-roundtrip",
      "type": "TYPST_EDIT_ROUNDTRIP",
      "payload": "$(context.selection.first.entry)"
    }
  ],
  "features": {
    "contextMenu": [
      {
        "id": "typst.context.edit",
        "order": 90,
        "icon": "description",
        "title": "Mit Typst-Vorlage bearbeiten",
        "actions": { "click": "typst.edit-roundtrip" },
        "rules": {
          "visible": ["app.selection.file", "app.selection.first.canUpdate", "!app.navigation.isTrashcan"]
        }
      }
    ],
    "toolbar": [
      {
        "id": "app.toolbar.more",
        "children": [
          {
            "id": "typst.toolbar.edit",
            "order": 90,
            "icon": "description",
            "title": "Mit Typst-Vorlage bearbeiten",
            "actions": { "click": "typst.edit-roundtrip" },
            "rules": {
              "visible": ["app.selection.file", "app.selection.first.canUpdate"]
            }
          }
        ]
      }
    ]
  }
}
```

In der praktischen Umsetzung sind bei ACA-Erweiterungen vier technische Eigenheiten zu beachten ([aca-guide], [aca-lab], [aca-issue-4393]):

1. **Synchrone Evaluatoren:** Alle Rule Evaluators müssen synchron einen `boolean` zurückgeben; asynchrone HTTP-Aufrufe (etwa um ein PDF vorab zu laden und ein `payload.json`-Envelope zu prüfen) schlagen fehl, sodass die Erkennung eines Typst-Dokuments zwingend auf bereits geladenen Knoten-Metadaten (Aspect, Typ oder Dateiname) beruhen muss ([aca-guide]).
2. **Pflichtfeld `parameters` bei Regeln:** Das Fehlen eines leeren `"parameters": []`-Arrays bei Top-Level-Regeln führt in ACA 7.5 zu einem Laufzeitfehler (`TypeError: ruleRef.parameters is not iterable`) ([aca-guide]).
3. **Build-Zeit-Integration statt dynamischer Remote-Webhooks:** Zwar liegen `*.plugin.json`-Dateien unter `assets/plugins/`, doch müssen eigene Effects, Evaluatoren oder Komponenten über `provideApplicationExtensions()` und `project.json` in das ACA-Build-Artefakt aufgenommen werden — wobei in ACA 7.5 / ADF 8.6 `AlfrescoApiService` aus `@alfresco/adf-content-services` (nicht `@alfresco/adf-core`) importiert und `AuthenticationService.getUsername()` genutzt werden muss ([aca-guide], [aca-lab], [aca-issue-4393]).
4. **Status von Alfresco Share:** **Alfresco Share** (`share.war`) sollte nicht als Ziel für neue UI-Extensions eingeplant werden, da es zwar weiterhin mit ACS 26.x ausgeliefert wird, im Hyland-Ökosystem aber strategisch zugunsten von ADF/ACA/ADW abgelöst ist ([rn-26-1], [share-eol]).

### 2.4 Event-getriebene Integration (Webhook-Äquivalent für `pg-boss`)

In den ausgewerteten REST-API-Definitionen und Repository-Konfigurationen von Alfresco Community sind keine nativen HTTP-Webhooks vorgesehen, die Dokumentänderungen direkt per POST an unseren Hono-Server melden würden. Stattdessen publiziert das Repository über das Subsystem **`repo.event2`** (standardmäßig aktiviert: `repo.event2.enabled=true`) strukturierte **CloudEvents 1.0** im JSON-Format an Apache ActiveMQ — standardmäßig an das Topic `amqp:topic:alfresco.repo.event2` ([event-model], [repo-props]). Das Event-Modell in `Alfresco/acs-event-model` umfasst Knoten-Lebenszyklusereignisse (`Created`, `Updated`, `Deleted`), sekundäre Kind- und Peer-Assoziationen sowie Audit-Einträge ([event-model]).

Für die Einspeisung in unsere `pg-boss`-Job-Queue stehen zwei Out-of-Process-Muster bereit (`APP.md`, [java-sdk]). Ein schlanker AMQP-1.0-Consumer (direkt im Bun-Adapter oder als dedizierter Bridge-Worker) abonniert das ActiveMQ-Topic — ab ACS 26.x zwingend mit konfigurierten Broker-Credentials (`ACTIVEMQ_ADMIN_LOGIN`/`PASSWORD` bzw. `SPRING_ACTIVEMQ_USER`/`PASSWORD`) — und überführt relevante Ereignisse idempotent in `pg-boss` ([acs-deploy], [rn-26-1], [repo-props]). Alternativ bietet das `Alfresco/alfresco-java-sdk` (Java 17+, Spring Boot 4.2+, Maven 3.3+) in Verbindung mit dem **Alfresco Event Gateway** eine verwaltete Subscriptions-API (`POST /v1/subscriptions`, `GET /v1/subscriptions/{id}`, `PATCH /v1/subscriptions/{id}`) mit serverseitigem Event-Typ-Filtering ([java-sdk], [rn-7-1], [event-gw-client]). Da das ältere Open-Source-Repository `AlfrescoArchive/alfresco-event-gateway` jedoch archiviert wurde und die Community-Variante des Gateways laut Archiv-Dokumentation nur ein einziges globales Topic (`alfresco.events.allEvents`) bereitstellte ([event-gw-archive]), bildet der direkte AMQP-Konsum von `alfresco.repo.event2` für einen schlanken TypeScript-Adapter den robusteren und wartungsärmeren Weg ohne zusätzlichen Java-Dienst ([repo-props]).

### 2.5 In-Process-Erweiterungen (AMPs, Web Scripts, Policies)

Über das Maven-basierte **Alfresco In-Process SDK** (`Alfresco/alfresco-sdk`, v4.17.0) lassen sich Java-Module (AMPs) direkt in `alfresco.war` einbetten — etwa um eigene WebScripts, `NodeServicePolicies` (wie `OnCreateNodePolicy`) oder Post-Commit-Aktionen über `AlfrescoTransactionSupport` auszuführen, die ausgehende HTTP-Aufrufe absetzen oder serverseitig `AuthenticationUtil.runAs(...)` verwenden ([inprocess-sdk], [runas-doc], [policies-postcommit]). Dieser Ansatz widerspricht jedoch unserem Architekturprinzip dünner, nicht-invasiver Adapter (`README.md`): In-Process-AMPs erzeugen hohe Upgrade-Kopplung (inklusive empfohlener Prüfungen mit dem `alfresco-extension-inspector` vor jedem ACS-Release-Sprung), koppeln uns an den Java-Release-Zyklus der Kunden-IT und werden von Alfresco selbst für Remote-Integrationen nicht mehr empfohlen ([rn-7-3], [rest-guide], [rn-7-2]).

## 3. Relevante Endpunkte im Detail

Alle modernen REST-Schnittstellen von Alfresco folgen demselben URL-Schema mit dem Standard-Netzwerk-Alias `-default-` ([core-yaml], [rest-guide], [err-404]). Zusätzlich stellt die API wohlbekannte Aliase bereit, die Einstiegspunkte ohne vorherige UUID-Suche adressierbar machen: `-root-` steht für `/Company Home`, `-shared-` für `/Company Home/Shared`, `-my-` für das persönliche Benutzerverzeichnis `/Company Home/User Homes/{userid}` und `-me-` für den aktuell authentifizierten Benutzer ([nodes-ref], [rest-guide], [nodes-java]).

### 3.1 Authentifizierung, OIDC-SSO, Tickets und CORS

Für unsere Architektur ohne eigenes LDAP-Handling (`README.md`) ist entscheidend, dass Alfresco Community seit ACS 23.2 über das eingebaute **`identity-service`-Subsystem** nicht mehr auf den abgekündigten _Alfresco Identity Service (AIS 2.0)_ beschränkt ist, sondern **jeden OIDC-konformen Identity Provider** (z. B. Keycloak, Entra ID, Auth0 oder Authentik) unterstützt ([oidc-props], [repo-ci], [ais-keycloak], [issue-2513]). Nutzen Kunde und unser Better-Auth-Layer denselben IdP, reicht unser Adapter das OIDC-Access-Token des angemeldeten Benutzers direkt als `Authorization: Bearer <jwt>` an die Alfresco REST API (und CMIS) durch (`APP.md`, [err-401], [oidc-bearer], [tickets-doc]).

Die zentralen Konfigurationsschalter in `alfresco-global.properties` für die IdP- und Browser-Anbindung sind ([oidc-props], [repo-props]):

| Property (`alfresco-global.properties`)                            | Standardwert                        | Integrationsrelevante Bedeutung & Fallstrick                                                                                          |
| ------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `identity-service.auth-server-url` / `identity-service.issuer-url` | `http://localhost:8180/auth` / leer | Basis-URL oder OIDC-Discovery-Issuer; bleibt `auth-server-url` leer, lädt ACS das Discovery-Dokument über `issuer-url` ([oidc-props]) |
| `identity-service.realm`                                           | `alfresco`                          | **Keycloak-spezifisch!** Muss für alle anderen OIDC-IdPs zwingend **leer** gelassen werden ([oidc-props])                             |
| `identity-service.resource`                                        | `alfresco`                          | Client-ID des ACS-Clients im IdP (`public-client` standardmäßig `true`) ([oidc-props])                                                |
| `identity-service.principal-attribute`                             | `preferred_username`                | JWT-Claim für die Benutzerzuordnung; muss in Access-Token und UserInfo-Antwort konsistent vorhanden sein ([oidc-props])               |
| `identity-service.client-id.validation.disabled`                   | `true`                              | Bei `false` wird der `azp`-Claim gegen `identity-service.resource` geprüft (für Produktion dringend empfohlen) ([oidc-props])         |
| `identity-service.audience` / `jwt-clock-skew-ms`                  | leer / Standard                     | Optionale `aud`-Prüfung und Zeitdrift-Toleranz in Millisekunden bei der JWT-Validierung ([oidc-props])                                |
| `cors.enabled` / `cors.allowed.origins`                            | `false` / leer                      | CORS ist in `repository.properties` **standardmäßig aus**; bei direkten Browser-Aufrufen explizit freizuschalten ([repo-props])       |

Eine relevante Interoperabilitäts-Nuance bei Nicht-Keycloak-IdPs (dokumentiert am Beispiel Authentik in Issue #2513) betrifft den Scope `offline_access`: Manche IdPs liefern Refresh-Tokens nur bei explizit angefordertem `offline_access`, während bestimmte interne Alfresco-Authentifikatoren Scopes historisch fest kodierten und die Admin-Konsole bei Keycloak die Zuweisung der `offline_access`-Rolle voraussetzt ([oidc-props], [issue-2513]).

Neben OIDC-Bearer-Tokens existiert die **Authentication Ticket API** unter `/alfresco/api/-default-/public/authentication/versions/1` ([rest-10-things], [auth-impl]):

| Methode & Pfad         | Zweck                                                 | Request / Auth                                                                                                                                                                         | Response & Statuscodes                                                                                                                                 |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /tickets`        | Login-Ticket erzeugen ([rest-10-things], [auth-impl]) | JSON `{"userId": "...", "password": "..."}` ([rest-10-things], [auth-impl])                                                                                                            | `200`/`201`: `{"entry": {"id": "TICKET_...", "userId": "..."}}`; `400` (fehlende Felder), `403` (Login fehlgeschlagen) ([rest-10-things], [auth-impl]) |
| `GET /tickets/-me-`    | Aktuelles Ticket validieren ([auth-impl])             | `Authorization: Basic base64(TICKET_...)` (empfohlen) oder `Bearer` via `RemoteUserMapper` oder `?alf_ticket=` (unsicher) ([rest-guide], [rest-10-things], [auth-impl], [tickets-doc]) | `200`: `{"entry": {"id": "TICKET_..."}}`; `400` (`me != -me-`/ungültiges Schema), `404` (ungültig/abgelaufen/Benutzer-Mismatch) ([auth-impl])          |
| `DELETE /tickets/-me-` | Ticket invalidieren (Logout) ([auth-impl])            | Wie oben ([auth-impl])                                                                                                                                                                 | `200`/`204` erfolgreich; `400`/`404` bei ungültigem Ticket ([auth-impl])                                                                               |

Zwei Betriebsdetails der Authentifizierung sind architektonisch entscheidend. Erstens teilt Alfresco standardmäßig **ein einziges Ticket pro Benutzer** über alle Sitzungen hinweg (`authentication.ticket.useSingleTicketPerUser=true`; die Standard-Lebensdauer liegt laut Spring-Konfiguration in Community-Hinweisen bei einer Stunde `P1H` mit Verlängerung bei Nutzung); ein `DELETE /tickets/-me-` meldet daher alle parallelen Integrationen desselben Users ab, sofern der Administrator die Option nicht auf `false` setzt ([ticket-ttl], [single-ticket]). Zweitens bietet das Content Repository — anders als Alfresco Process Services ([aps-impersonation]) — **keinen offiziellen Public-REST-Header zur Benutzer-Impersonation**. Zwar kann das `external`-Authentifizierungssubsystem (`RemoteUserMapper` über einen Proxy-Header wie `X-Alfresco-...`) Benutzerkonten übernehmen, doch darf ein solcher Header aus Sicherheitsgründen niemals außerhalb eines strikt isolierten Reverse Proxys erreichbar sein ([auth-impl], [ext-auth-warn]). Unsere Festlegung aus `README.md`, ausschließlich mit delegierten OIDC-User-Tokens zu arbeiten, entspricht exakt dem empfohlenen Produktionsmuster für Alfresco.

### 3.2 Nodes, Multipart-Upload, Download und Metadaten-Updates

Der Kern aller Dokumentenoperationen liegt in der **Core API** unter `/alfresco/api/-default-/public/alfresco/versions/1` ([core-yaml]):

| Methode & Pfad                        | Funktion                                                                                 | Zentrale Query-Parameter                                                                                                                                                        | Wichtige Semantik & Besonderheiten                                                                                                                                                                                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /nodes/{nodeId}`                 | Knoten-Metadaten lesen ([nodes-java])                                                    | `include`, `relativePath`, `fields` ([core-yaml], [nodes-java])                                                                                                                 | Aliase `-root-`, `-shared-`, `-my-` erlaubt; `include` liefert optional `allowableOperations,aspectNames,association,isFavorite,isLink,isLocked,path,permissions,properties,definition` ([core-yaml], [nodes-java])                                                                                |
| `GET /nodes/{nodeId}/children`        | Ordnerinhalte listen ([nodes-java])                                                      | `skipCount` (`0`), `maxItems` (`100`), `orderBy`, `where`, `include`, `includeSource`, `relativePath`, `fields`, `omitTotalItems` ([core-yaml], [nodes-java], [rest-10-things]) | Default-Sortierung `isFolder DESC,name ASC`; `where=(isFile=true)` filtert Dateien; liefert primäre und sekundäre Kinder ([nodes-java], [rest-10-things])                                                                                                                                          |
| `POST /nodes/{nodeId}/children`       | Ordner/Dokument anlegen oder Datei hochladen ([nodes-ref], [nodes-java])                 | `autoRename`, `majorVersion`, `versioningEnabled`, `include`, `fields` ([core-yaml], [nodes-java])                                                                              | Unterstützt **JSON** (`NodeBodyCreate`: `name`, `nodeType`, `aspectNames`, `properties`, `relativePath`) und **`multipart/form-data`** (`filedata`, `name`, `nodeType`, `relativePath`, `overwrite`, `renditions` sowie QName-Properties als Form-Felder) ([nodes-ref], [core-yaml], [nodes-java]) |
| `PUT /nodes/{nodeId}`                 | Metadaten, Typ, Aspects & Rechte aktualisieren ([nodes-ref], [rest-part4], [rest-part3]) | `include`, `fields` ([nodes-ref], [core-yaml])                                                                                                                                  | **Partielles Update** für `properties` und `name`, aber **vollständiger Ersatz** für `aspectNames` ([nodes-ref], [rest-part4], [nodes-api-ts])                                                                                                                                                     |
| `GET /nodes/{nodeId}/content`         | Binärdatei herunterladen (Round-Trip) ([nodes-api-ts], [nodes-java])                     | `attachment` (`true`/`false`), Header `If-Modified-Since`, `Range` ([nodes-api-ts], [nodes-java])                                                                               | Streamt das PDF/A-3b direkt für `extractEnvelope()` (`APP.md`, [nodes-java])                                                                                                                                                                                                                       |
| `PUT /nodes/{nodeId}/content`         | Binärinhalt aktualisieren (neue Version) ([nodes-api-ts], [nodes-java])                  | `majorVersion` (`false`), `comment`, `name` (optionales Umbenennen) ([nodes-api-ts], [nodes-java])                                                                              | Body ist roher Binär-Stream (`Content-Type: application/pdf`); `majorVersion` oder `comment` aktiviert automatisch `cm:versionable` ([nodes-api-ts], [nodes-java], [rest-part5])                                                                                                                   |
| `DELETE /nodes/{nodeId}`              | In Papierkorb verschieben oder endgültig löschen ([nodes-ref])                           | `permanent` (`true`/`false`) ([nodes-ref])                                                                                                                                      | `permanent=true` erfordert Eigentümer- oder Admin-Rechte ([nodes-ref])                                                                                                                                                                                                                             |
| `POST /nodes/{nodeId}/copy` & `/move` | Kopieren bzw. Verschieben ([nodes-ref], [nodes-api-ts])                                  | `include`, `fields` ([nodes-ref])                                                                                                                                               | Body: `{"targetParentId": "...", "name": "..."}`; `copy` übernimmt Properties, Aspects und Tags, aber keine Locks, Ratings oder Kommentare ([nodes-ref], [nodes-api-ts])                                                                                                                           |

Drei subtile Verhaltensregeln dieser Endpunkte sind für unseren Adapter fehlerkritisch:

1. **Neuanlage vs. Update (Atomaritäts-Asymmetrie):** Beim erstmaligen Speichern eines gerenderten PDF/A-3b werden Binärdatei, Zielpfad (`relativePath` legt fehlende Unterordner automatisch an), `nodeType` und benutzerdefinierte QName-Properties in **einem einzigen** `POST /nodes/{parentId}/children`-Request (`multipart/form-data`) übertragen; lediglich Properties der Typen `d:content` und `d:category` sind auf diesem Weg nicht zulässig (Kategorien werden über `/category-links` zugewiesen), und abweichende Berechtigungen (`permissions`) erfordern einen anschließenden `PUT /nodes/{nodeId}`-Aufruf ([nodes-ref], [rn-7-4], [rest-part3]). Beim **Überschreiben/Versionieren** eines bestehenden PDF/A-3b aktualisiert `PUT /nodes/{nodeId}/content` dagegen ausschließlich den Binärstrom (plus optional `name`), nicht jedoch Custom-Properties ([rest-part4], [nodes-api-ts]). Auch der `overwrite`-Parameter im Multipart-`POST` aktualisiert laut Community-Diskussion zwar Inhalt und Version, aber keine geänderten Properties ([overwrite-issue]). Ein Round-Trip-Speichern erfordert daher zwingend **zwei sequentielle Requests**: zuerst `PUT /nodes/{nodeId}/content` und danach `PUT /nodes/{nodeId}` ([overwrite-issue], [rest-part4], [nodes-api-ts]).
2. **Die `aspectNames`-Überschreibungsfalle bei `PUT /nodes/{nodeId}`:** Enthält der JSON-Body ausschließlich `properties`, ergänzt Alfresco fehlende zugehörige Aspects automatisch (beispielsweise fügt das Setzen von `exif:manufacturer` selbsttätig `exif:exif` hinzu) ([rest-part4]). Sobald hingegen das Array `aspectNames` explizit im `PUT`-Body übergeben wird, **ersetzt** es die komplette bestehende Aspect-Menge des Knotens ([nodes-ref], [nodes-api-ts]). Die API-Dokumentation verlangt daher zwingend, vor dem Hinzufügen oder Entfernen von Aspects zuerst `GET /nodes/{nodeId}` abzurufen, die vollständige Liste zu mergen und komplett zurückzuschreiben — andernfalls droht der stille Verlust bestehender Aspects wie `cm:versionable` oder kundenspezifischer Fach-Aspects ([nodes-ref], [nodes-api-ts]).
3. **Asynchrone Renditions ohne Fehlerabbruch:** Wird im Multipart-Upload `renditions=doclib` angefordert, läuft die Vorschau-Erzeugung im Hintergrund; fehlt ein passender Transformer, schlägt die Rendition still fehl, ohne dass der Upload selbst einen Fehler liefert ([nodes-java]).

### 3.3 Versionierung, Locking und Checkout (Round-Trip-Absicherung)

Für verlustfreie Round-Trip-Bearbeitungen, bei denen Anwender ein archiviertes PDF/A-3b erneut in die Formular-UI laden, Daten anpassen und als neue Version sichern, stellt die Core API dedizierte Versions- und Sperrendpunkte bereit (`APP.md`, [rest-part5], [versions-api]):

| Methode & Pfad                                     | Funktion                                                           | Parameter / Request-Body                                                                                                               | Verhalten & Hinweise                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /nodes/{nodeId}/versions`                     | Versionshistorie abrufen ([rest-part5], [versions-api])            | `include` (`properties,aspectNames`), `fields`, `skipCount`, `maxItems` ([versions-api])                                               | Absteigend nach Änderungszeit sortiert (neueste Version zuerst) ([versions-api])                                                                                                                                                                                        |
| `GET /nodes/{nodeId}/versions/{versionId}`         | Metadaten einer Version ([versions-api])                           | `versionId` = Versionslabel (z. B. `1.0`) ([versions-api])                                                                             | Liefert `VersionEntry` inkl. `versionComment` ([rest-part5], [versions-api])                                                                                                                                                                                            |
| `GET /nodes/{nodeId}/versions/{versionId}/content` | Binärinhalt einer alten Version ([versions-api])                   | `attachment`, `If-Modified-Since` ([versions-api])                                                                                     | Ermöglicht bei Bedarf das Prüfen historischer `manifest.json`-Stände (`APP.md`, [versions-api])                                                                                                                                                                         |
| `POST /nodes/{nodeId}/versions/{versionId}/revert` | Alte Version wiederherstellen ([api-explorer-web], [versions-api]) | `RevertBody`: `{"majorVersion": true, "comment": "..."}` ([versions-api])                                                              | Promoviert Inhalt und Metadaten als **neue** Version an die Spitze der Historie ([versions-api])                                                                                                                                                                        |
| `DELETE /nodes/{nodeId}/versions/{versionId}`      | Einzelne Version löschen ([versions-api])                          | Pfadparameter `nodeId`, `versionId` ([versions-api])                                                                                   | Unwiderruflich; die letzte verbleibende Version kann nicht direkt gelöscht werden (Historie leeren erfordert Entfernen von `cm:versionable`) ([versions-api])                                                                                                           |
| `POST /nodes/{nodeId}/lock`                        | Datei sperren ([nodes-api-ts], [lock-perms-schema])                | `NodeBodyLock`: `{"timeToExpire": 1800, "type": "ALLOW_OWNER_CHANGES", "lifetime": "EPHEMERAL"}` ([nodes-api-ts], [lock-perms-schema]) | Nur auf `cm:content` (und Subtypen); `type`: `ALLOW_OWNER_CHANGES` (Default) oder `FULL`; `lifetime`: `PERSISTENT` (DB) oder `EPHEMERAL` (flüchtig ohne DB-Overhead); `timeToExpire` in Sekunden (`0` = unbegrenzt) ([nodes-api-ts], [nodes-java], [lock-perms-schema]) |
| `POST /nodes/{nodeId}/unlock`                      | Sperre aufheben ([nodes-java], [rest-part5])                       | `{}` (optional `includeChildren`, `allowCheckedOut`) ([nodes-java], [rest-part5])                                                      | Nur durch Lock-Owner oder Administrator; bricht ab, falls Knoten ausgecheckt ist (sofern nicht per `allowCheckedOut` überschrieben) ([nodes-java])                                                                                                                      |

Ein wichtiges Abgrenzungsdetail betrifft **Locking gegenüber Check-out (Private Working Copy / PWC)**: Während `POST /nodes/{nodeId}/lock` mit `ALLOW_OWNER_CHANGES` und `timeToExpire` für eine kurzlebige Web-Formular-Sitzung optimal geeignet ist — andere Benutzer erhalten beim konkurrierenden Speichern einen `409 Conflict`, während der Lock-Eigentümer speichern und anschließend entsperren kann —, ist der vollwertige PWC-Workflow (`checkOut` erzeugt eine separate Arbeitskopie, `checkIn` überführt diese in das Original) in Alfresco traditionell über **CMIS 1.1** (sowie veraltete Slingshot-WebScripts) abgebildet ([rest-part5], [cmis-browser], [cmis-pwc-blog]). Zwar hat ADF (`alfresco-ng2-components`, Commit `ACS-12332`) jüngst `checkoutNode` und `cancelCheckoutNode` im `NodesApiService` ergänzt, doch dokumentiert die Service-Referenz keinen zugehörigen `checkin`-Endpunkt ([adf-nodes]). Für einen reinen REST-v1-Adapter bleibt deshalb **Lock -> `PUT /content` -> `PUT /nodes/{id}` -> Unlock** das durchgängigste Synchronisationsmuster.

### 3.4 Berechtigungen, Sites, Personen, Kategorien und Assoziationen

Berechtigungen werden in Alfresco direkt am Knoten berechnet und lassen sich über `GET /nodes/{nodeId}?include=allowableOperations,permissions` abrufen ([core-yaml], [rest-part3], [node-model]). Das Array `allowableOperations` enthält die effektiv zulässigen Aktionen des aktuellen Benutzers — insbesondere `create`, `update`, `delete` und `updatePermissions` — und eignet sich unmittelbar als DMS-unabhängiges Berechtigungs-Gate vor dem Öffnen der Formular-UI ([node-model], [adf-content-svc]). Das Objekt `permissions` (`PermissionsInfo`) liefert ergänzend `isInheritanceEnabled`, `inherited`, `locallySet` (Einträge mit `authorityId`, `name`, `accessStatus`) und `settable` (zuweisbare Rollen wie `Coordinator`, `Collaborator`, `Contributor`, `Editor`, `Consumer`) ([rest-part3], [lock-perms-schema], [perms-doc]); ACL-Änderungen werden über `PUT /nodes/{nodeId}` im `permissions`-Block übermittelt ([rest-part3]).

Für Benutzerkontext, Akten-Navigation und Querverweise stehen innerhalb der Core API weitere Ressourcen bereit. Über `GET /people/-me-` lässt sich das Profil des angemeldeten Benutzers für Briefkopf- oder Absender-Vorbelegungen in `payload.json` lesen, während `GET /sites`, `GET /sites/{siteId}/containers` (liefert u. a. die `documentLibrary`-Node-ID einer Site) und `GET /sites/{siteId}/members` die Struktur von Arbeitsbereichen erschließen ([rest-guide], [sites-api-ts], [site-members]). Querverweise ohne Datei-Duplikate entstehen über `POST /nodes/{nodeId}/secondary-children` (Einbindung desselben Dokuments in mehrere Akten) sowie `GET/POST /nodes/{nodeId}/targets` (`{"targetId": "...", "assocType": "..."}` für gerichtete Peer-Assoziationen, etwa vom erzeugten Vertrag auf einen Kunden-Knoten) ([nodes-ref], [rest-part6], [api-explorer-web]). Seit ACS 7.4 bietet die Core API zudem dedizierte Kategorie-Endpunkte (`GET/POST /nodes/{nodeId}/category-links`, `DELETE /nodes/{nodeId}/category-links/{categoryId}` sowie Taxonomie-Pflege unter `/categories/{categoryId}` und `/categories/{categoryId}/subcategories`) ([rn-7-4]). Ausführbare Repository-Aktionen lassen sich über `GET /action-definitions` und `GET /nodes/{nodeId}/action-definitions` abfragen ([api-explorer-web]); für die in den ACS-7.4-Release-Notes erwähnten Folder-Rules-Funktionen lagen die genauen REST-Pfadspezifikationen in den ausgewerteten Quellen hingegen nicht im Volltext vor und müssen bei Bedarf am Live-`/api-explorer` geprüft werden ([rn-7-4]).

### 3.5 Suche, Model-Introspektion und CMIS 1.1

Die **Search API** unter `/alfresco/api/-default-/public/search/versions/1` konzentriert sich auf den Endpunkt **`POST /search`**, der sämtliche Parameter ausschließlich im JSON-Body (`SearchRequest`) akzeptiert und URL-Query-Parameter ignoriert ([search-yaml]). Unterstützt werden die Abfragesprachen `afts` (Standard, etwa `+SITE:'projekt' AND EXACTTYPE:'cm:content' AND cm:name:angebot*`), `cmis` und `lucene`, kombiniert mit `paging` (`maxItems`, `skipCount` — standardmäßig auf 100 Treffer begrenzt; `searchAfterToken` ist Enterprise-exklusiv), `include` (`aspectNames`, `properties`, `isLink`), `fields`, `sort` (nicht bei CMIS), `filterQueries`, `scope.locations` (`nodes`, `versions`, `deleted-nodes`), `highlight` sowie Facetten ([search-yaml]). Neben dem asynchronen Suchindex unterstützt Alfresco **Transactional Metadata Queries (TMDQ / `db-afts`)**, die direkt auf der Datenbank laufen und einfache Gleichheits-, Typ-, Aspect-, Parent- und Datumsbereichs-Abfragen ohne Indexierungs-Verzögerung beantworten — allerdings mit der Einschränkung, dass `IS NULL` nur explizit als `NULL` gespeicherte Properties findet und Sortierungen auf `d:mltext`-Feldern undefiniert sind ([tmdq-mltext], [tmdq-dbafts]).

Für die **automatische Schema-Introspektion** (z. B. beim Prüfen kundenspezifischer Mapping-Profile gegen das Ziel-Repository) stehen vier Wege zur Verfügung:

1. **Knotenbezogene Definition (`include=definition`):** `GET /nodes/{nodeId}?include=definition` liefert das `Definition`-Objekt mit den Property-Definitionen des jeweiligen Knotens direkt über die stabile Core API ([core-yaml], [node-model]).
2. **Public Model API (`alfresco-model.yaml`):** Gehört als `alfresco-model-rest-api` zu den sieben offiziellen REST-API-Familien im API Explorer ([openapi-list], [api-explorer-web], [model-rest-mvn]). Da der vollständige YAML-Inhalt von `alfresco-model.yaml` in den ausgewerteten Quellen nicht enthalten war, müssen die exakten Endpunkt-Pfade und Filter-Parameter für globale Typ- und Aspect-Abfragen vor einer Implementierung direkt im `/api-explorer` der Ziel-Instanz nachgeschlagen werden.
3. **Legacy Dictionary WebScript:** `GET /alfresco/service/api/dictionary` liefert das gesamte Repository-Wörterbuch als JSON, unterstützt aber laut Entwickler-Feedback keine zuverlässige serverseitige Filterung auf einzelne Custom Models ([dict-api], [dict-filter]).
4. **Private Custom Model Manager (CMM) API:** Unter `/alfresco/api/-default-/private/alfresco/versions/1/cmm` verwaltet Alfresco dynamisch angelegte Custom Models (z. B. `.../cmm/{model}/types/{type}`); als `private`-API sollte dieser Pfad nicht als stabiler Integrationsvertrag dienen ([cmm-private]).

Für einen gezielten **CMIS-1.1-Browser-Binding-Zugriff** (`/alfresco/api/-default-/public/cmis/versions/1.1/browser`) erfolgen Lesezugriffe per `GET` mit `cmisselector` (`object`, `properties`, `children`, `content`, `version`, `acl`, `renditions`, `relationships`, `parents`, `policies` sowie dem empfohlenen Parameter `succinct=true` für kompaktes JSON) und Schreibzugriffe per `POST` (`multipart/form-data`) mit `cmisaction` (`createDocument`, `createFolder`, `update`, `delete`, `query`, `checkOut`, `checkIn`) ([cmis-browser]). Beim Anlegen eines Dokuments mit Custom Type und Aspect werden im Form-Payload zunächst `cmis:objectTypeId` mit `D:`-Präfix sowie `cmis:secondaryObjectTypeIds` mit `P:`-Präfix gesetzt, bevor die zugehörigen Aspect-Properties übergeben werden ([cmis-browser], [cmis-prefixes]).

### 3.6 Fehlercodes und Error-Payload

Alle V1-REST-Endpunkte liefern Fehler in einer einheitlichen JSON-Hülle zurück, die `errorKey`, `statusCode`, `briefSummary`, `stackTrace` (aus Sicherheitsgründen in aktuellen Versionen maskiert) und `descriptionURL` umfasst ([search-yaml], [rest-part5], [err-400], [err-500]):

```json
{
  "error": {
    "errorKey": "version already exists.",
    "statusCode": 409,
    "briefSummary": "04250716 version already exists.",
    "stackTrace": "For security reasons the stack trace is no longer displayed, but the property is kept for previous versions.",
    "descriptionURL": "[https://api-explorer.alfresco.com](https://api-explorer.alfresco.com)"
  }
}
```

Für die Fehlerbehandlung im Adapter sind vor allem folgende HTTP-Statuscodes relevant:

- `400 Bad Request`: fehlende Pflichtparameter, ungültige Argumente oder nicht unterstützte Auth-Header ([auth-impl], [err-400])
- `401 Unauthorized`: fehlendes oder abgelaufenes Bearer-Token bzw. Ticket ([err-401])
- `403 Forbidden`: fehlende Knotenrechte oder fehlgeschlagener Login ([auth-impl], [err-403])
- `404 Not Found`: unbekannte `nodeId` oder ungültiges/abgelaufenes Ticket auf `/tickets/-me-` ([err-404], [auth-impl])
- `409 Conflict`: Versionskonflikte oder Schreibversuche Dritter auf gesperrte Knoten ([rest-part5])
- `500 Internal Server Error`: serverseitige Ausnahmen ([err-500])

Bei Verstößen gegen Content-Model-Constraints, Pflicht-Properties oder Pflicht-Assoziationen ist im REST-Kontext typischerweise mit `422 Unprocessable Entity` zu rechnen; die konkreten Alfresco-`errorKey`-Werte hierfür lagen in den ausgewerteten Quellen nicht vollständig vor und sind gegen eine Testinstanz zu verifizieren ([rest-part6]).

## 4. Datenstrukturen und Alfresco Content Model

Für die Planung einer DMS-neutralen Datenstruktur lohnt die saubere Trennung zwischen den **Laufzeit-Objekten der APIs** (`Node`, `PermissionsInfo`, `RepoEvent`) und dem **Meta-Modell (`Content Model`)** aus dem `data-model`-Modul ([repo], [event-model], [content-models], [node-model]).

### 4.1 Zentrale JSON-Datenstrukturen der APIs

#### Knoten-Struktur (`Node`)

Ein Knoten in der Core- und Search-API (`Node`, eingewickelt in `{"entry": ...}`) umfasst neun Pflichtfelder (`id`, `name`, `nodeType`, `isFolder`, `isFile`, `createdAt`, `createdByUser`, `modifiedAt`, `modifiedByUser`) sowie optionale, teils per `include` angeforderte Blöcke (`content`, `parentId`, `isLocked`, `isLink`, `isFavorite`, `aspectNames`, `properties`, `allowableOperations`, `path`, `permissions`, `definition`) ([search-yaml], [node-model]). Das folgende illustrative Beispiel zeigt eine typische Knoten-Antwort für ein erzeugtes PDF/A-3b ([rest-part4], [rest-part5], [rest-part3], [node-model]):

```json
{
  "entry": {
    "id": "8c37b5b7-b96f-49ef-817e-9808bf2309f9",
    "name": "rechnung-2026-0412.pdf",
    "nodeType": "acme:invoice",
    "isFolder": false,
    "isFile": true,
    "isLocked": false,
    "parentId": "bd8f1283-3e84-4585-aafc-12da26db760f",
    "createdAt": "2026-11-01T14:57:24.388+0000",
    "createdByUser": { "id": "m.muster", "displayName": "Max Mustermann" },
    "modifiedAt": "2026-11-02T00:40:51.931+0000",
    "modifiedByUser": { "id": "m.muster", "displayName": "Max Mustermann" },
    "content": {
      "mimeType": "application/pdf",
      "mimeTypeName": "Adobe PDF Document",
      "sizeInBytes": 84210,
      "encoding": "UTF-8"
    },
    "aspectNames": ["cm:titled", "cm:auditable", "cm:versionable", "acme:typstManaged"],
    "properties": {
      "cm:title": "Rechnung 2026-0412",
      "cm:versionLabel": "1.0",
      "cm:versionType": "MAJOR",
      "acme:invoiceDate": "2026-11-01",
      "acme:customerId": "K-10492"
    },
    "allowableOperations": ["update", "delete", "updatePermissions"],
    "permissions": {
      "isInheritanceEnabled": true,
      "inherited": [
        {
          "authorityId": "GROUP_site_finance_SiteCollaborator",
          "name": "SiteCollaborator",
          "accessStatus": "ALLOWED"
        }
      ],
      "locallySet": [],
      "settable": ["Contributor", "Collaborator", "Coordinator", "Editor", "Consumer"]
    }
  }
}
```

#### Event-Struktur (`RepoEvent` / CloudEvents 1.0)

Über `amqp:topic:alfresco.repo.event2` emittiert das Repository CloudEvents-1.0-Nachrichten für die Event-Typen `org.alfresco.event.node.Created`, `org.alfresco.event.node.Updated`, `org.alfresco.event.node.Deleted`, `org.alfresco.event.assoc.child.Created`/`Deleted`, `org.alfresco.event.assoc.peer.Created`/`Deleted` sowie `org.alfresco.event.audit.entry.Created` ([event-model], [repo-props]). Bei `Updated`-Events liefert `data.resourceBefore` gezielt die vorherigen Werte der geänderten Attribute ([event-model]):

```json
{
  "specversion": "1.0",
  "type": "org.alfresco.event.node.Updated",
  "id": "c7a6b2d4-3b91-4d9d-9f4e-92c1e6e18f20",
  "source": "/alfresco-repo-instance",
  "time": "2026-11-02T00:40:52.100Z",
  "dataschema": "[https://api.alfresco.com/schema/event/repo/v1?type=nodeUpdated](https://api.alfresco.com/schema/event/repo/v1?type=nodeUpdated)",
  "datacontenttype": "application/json",
  "data": {
    "eventGroupId": "tx-98234",
    "resource": {
      "@type": "NodeResource",
      "id": "8c37b5b7-b96f-49ef-817e-9808bf2309f9",
      "name": "rechnung-2026-0412.pdf",
      "nodeType": "acme:invoice",
      "isFolder": false,
      "isFile": true,
      "primaryHierarchy": ["bd8f1283-3e84-4585-aafc-12da26db760f"],
      "content": {
        "mimeType": "application/pdf",
        "sizeInBytes": 84210,
        "encoding": "UTF-8"
      },
      "aspectNames": ["cm:titled", "cm:auditable", "cm:versionable", "acme:typstManaged"],
      "properties": {
        "cm:title": "Rechnung 2026-0412",
        "cm:versionLabel": "2.0"
      }
    },
    "resourceBefore": {
      "@type": "NodeResource",
      "properties": { "cm:versionLabel": "1.0" }
    },
    "resourceReaderAuthorities": ["GROUP_site_finance_SiteCollaborator"],
    "resourceDeniedAuthorities": []
  }
}
```

### 4.2 Alfresco Content Model und Mapping auf JSON Schema (draft-07)

Ein Alfresco Content Model definiert für einen eindeutigen Namespace und ein Präfix (QName-Muster `prefix:localName`) **Typen** (genau ein `nodeType` pro Knoten mit Einfachvererbung, z. B. `cm:content` oder `cm:folder`), **Aspects** (beliebig viele dynamisch anhängbare Property-Pakete, z. B. `cm:titled`, `cm:versionable` oder kundenspezifische Fach-Aspects), **Properties** mit typisierten Werten (`d:*`) sowie **Constraints** (`LIST`, `REGEX`, `LENGTH`, `MINMAX`) ([content-models], [type-vs-aspect], [model-datatypes], [model-constraints]).

Während die vollständigen Geschäftsdaten im PDF/A-3b-Envelope (`payload.json`, `schema.json`, `manifest.json`) DMS-neutral erhalten bleiben, projiziert der Adapter über ein separates Mapping-Profil nur ausgewählte Indexfelder auf den Alfresco-Knoten (`cm:content`, `1x nodeType`, `Nx aspectNames`, `QName properties`):

| Kategorie    | JSON Schema (draft-07)                    | Alfresco Content Model                                                         | Risiko       | Adapter-Hinweis                                                                                                                                            |
| ------------ | ----------------------------------------- | ------------------------------------------------------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datentyp     | `type: "string"` (einsprachig)            | `d:text` ([content-models])                                                    | 1:1 Sicher   | Standard für Indexfelder; Volltext- oder Exact-Match-Indexierung ohne Locale-Seiteneffekte.                                                                |
| Datentyp     | `type: "string"` (mehrsprachig)           | `d:mltext` ([content-models])                                                  | Achtung      | Speichert Werte je Locale; bei mehreren Locales ist Sortierung undefiniert und Suche fehleranfällig ([tmdq-mltext], [mltext-solr], [mltext-pitfall]).      |
| Datentyp     | `type: "integer"`                         | `d:int` / `d:long` ([content-models])                                          | 1:1 Sicher   | Direkte Abbildung; für große Zähler oder IDs `d:long` bevorzugen.                                                                                          |
| Datentyp     | `type: "number"`                          | `d:double` / `d:float` ([content-models])                                      | Achtung      | Hinweis für ACS 26.2/26.3: Facetten-Aggregation auf `d:double` kann eine `ClassCastException` werfen ([issue-4525]).                                       |
| Datentyp     | `type: "boolean"`                         | `d:boolean` ([content-models])                                                 | 1:1 Sicher   | Direkte 1:1-Abbildung für Flags und Statusmerkmale.                                                                                                        |
| Datentyp     | `format: "date"` / `"date-time"`          | `d:date` / `d:datetime` ([content-models], [model-datatypes])                  | 1:1 Sicher   | Tagesdaten als `d:date` ohne Zeitzonen-Shift, Zeitpunkte als ISO-Instant (`d:datetime`).                                                                   |
| Datentyp     | `type: "array"` (primitive Werte)         | `multiValued: true` (z. B. auf `d:text`) ([content-models])                    | Achtung      | Keine `null`-Elemente in Listen zulässig ([cmis-spec]); DB-Sortierung erfolgt nur nach einem Wert und filtert `NULL` per `INNER JOIN` aus ([tmdq-mltext]). |
| Constraint   | `enum`                                    | `LIST` (`ListOfValuesConstraint`) ([model-constraints])                        | 1:1 Sicher   | Feste Werteliste im Modell hinterlegbar; ermöglicht exakte Facetten-Filterung.                                                                             |
| Constraint   | `pattern`                                 | `REGEX` (`RegexConstraint`) ([model-constraints])                              | 1:1 Sicher   | Direkt als Built-in-Constraint für Formate (z. B. Belegnummern) abbildbar.                                                                                 |
| Constraint   | `minLength` / `maxLength`                 | `LENGTH` (`StringLengthConstraint`) ([model-constraints], [constraint-params]) | 1:1 Sicher   | Erzwingt `minLength`- und/oder `maxLength`-Grenzen serverseitig.                                                                                           |
| Constraint   | `minimum` / `maximum`                     | `MINMAX` (`NumericRangeConstraint`) ([model-constraints], [constraint-params]) | 1:1 Sicher   | Prüft numerische Grenzwerte über `minValue` und/oder `maxValue`.                                                                                           |
| Nur PDF/A-3b | `type: "object"` (verschachtelt)          | Nicht nativ abbildbar                                                          | Nur PDF/A-3b | Verbleibt vollständig in `payload.json`; nur gezielte Einzelfelder per Mapping abflachen.                                                                  |
| Nur PDF/A-3b | `type: "array"` (Objektlisten / Tabellen) | Nicht nativ abbildbar                                                          | Nur PDF/A-3b | `multiValued` trägt keine komplexen Strukturen; Positionslisten bleiben im Envelope.                                                                       |

Zusätzlich kennt Alfresco Spezialtypen wie `d:noderef` (Verweis auf einen anderen Knoten) und `d:encrypted` ([model-datatypes]).

#### Vier kritische Schreib- und Round-Trip-Fallen

1. **`PUT aspectNames` = Vollersatz:** Vor dem Hinzufügen oder Entfernen von Aspects stets `GET /nodes/{nodeId}` lesen und die komplette Liste senden — sonst gehen bestehende Aspects verloren ([nodes-ref], [nodes-api-ts]).
2. **Update = 2 nicht-atomare Calls:** `POST .../children` mit `overwrite` aktualisiert keine Properties ([overwrite-issue]). Datei- und Metadaten-Updates erfordern `PUT .../content` plus `PUT /nodes/{nodeId}` ([rest-part4], [nodes-api-ts]).
3. **`d:mltext` & `sys:locale`-Falle:** API-Uploads setzen `sys:locale` nach Client-Sprache. Ohne aktivierte Cross-Locale-Unterstützung (z. B. `alfresco.cross.locale.datatype.*` bei Solr) bleiben Dokumente für Nutzer mit anderer Locale unsichtbar; zudem können verschiedene Clients unterschiedliche lokalisierte Werte lesen ([mltext-solr], [mltext-pitfall]).
4. **Dateinamen-Regex (`cm:name`):** `name` darf weder `* " < > \ / ? : |` noch abschließende Leerzeichen oder einen Punkt (`.`) am Ende enthalten — der Adapter muss Dateinamen vorab bereinigen ([search-yaml], [node-model], [nodes-api-ts]).

## 5. Ableitung für unsere Datenstruktur und den DMS-Adapter

### 5.1 Trennung von PDF/A-3b-Envelope und Alfresco-Mapping-Profil

Damit der Typst-Core (`APP.md`) vollständig DMS-neutral bleibt, sollten Templates niemals Alfresco-QNames, `nodeType` oder `aspectNames` in `schema.json` oder `payload.json` fest verdrahten. Stattdessen verknüpft ein separates, adapter-spezifisches Mapping-Profil (pro Kunde/Template) Pfade aus `payload.json` mit Alfresco-Zieltypen, Aspects und QName-Properties:

```json
{
  "dms": "alfresco",
  "templateId": "angebot-standard",
  "target": {
    "nodeType": "acme:offerDocument",
    "requiredAspects": ["cm:titled", "cm:versionable", "typst:managed"],
    "filenameTemplate": "Angebot_{{offerNumber}}_{{customerName}}.pdf"
  },
  "fields": [
    {
      "payloadPath": "customer.number",
      "dmsField": "acme:customerNumber",
      "dmsType": "d:text",
      "source": "parentFolder",
      "direction": "both"
    },
    {
      "payloadPath": "document.title",
      "dmsField": "cm:title",
      "dmsType": "d:mltext",
      "direction": "write"
    },
    {
      "payloadPath": "offer.validUntil",
      "dmsField": "acme:validUntil",
      "dmsType": "d:date",
      "direction": "write"
    }
  ],
  "envelopeMarkers": {
    "typst:templateId": "$manifest.templateId",
    "typst:schemaVersion": "$schema.version"
  }
}
```

Dieses getrennte Mapping-Profil fängt drei Alfresco-Eigenheiten auf, ohne den Core zu belasten. Durch `requiredAspects` wird die Multi-Aspect-Komposition explizit abgebildet (während flachere Adapter wie Paperless-ngx das Feld als Tags deuten oder ignorieren können) ([type-vs-aspect]). Ein dezidierter Marker-Aspect wie `typst:managed` löst zudem das synchrone Evaluator-Limit der ACA-UI: Das Kontextmenü blendet _„Mit Typst bearbeiten“_ exakt bei Dokumenten mit PDF/A-3b-Envelope ein, ohne beim Rechtsklick die PDF-Datei herunterladen zu müssen ([aca-guide], [aca-evaluators]). Schließlich ermöglicht `source: "parentFolder"` die Vorbelegung von Akten-Metadaten (wie Kunden- oder Vorgangsnummern), die in Alfresco häufig als Aspect am übergeordneten Ordner (`cm:folder`) statt erst am Dokument gepflegt sind ([type-vs-aspect]).

### 5.2 Leitlinien für `schema.json` und `payload.json`

Aus den Datentyp- und Validierungsgrenzen von Alfresco ergeben sich vier direkte Regeln für unsere eigenen Vorlagen-Schemas:

1. **Flache Projektionsfelder vs. Envelope-Daten:** Ausschließlich skalare Felder (`string`, `integer`, `number`, `boolean`, `date`, `date-time`) sowie flache Arrays primitiver Werte ohne `null`-Einträge eignen sich für eine 1:1-Projektion auf DMS-Indexfelder, während verschachtelte Objektlisten (etwa Rechnungspositionen oder Beteiligten-Tabellen) sowie Markdown-Freitexte strikt im PDF/A-3b-`payload.json` verbleiben (`APP.md`, [content-models], [cmis-spec], [model-datatypes]).
2. **Standard-JSON-Schema-Constraints nutzen:** Vorlagen-Schemas sollten konsequent `enum`, `pattern`, `minLength`/`maxLength` und `minimum`/`maximum` verwenden, weil diese unmittelbar den vier eingebauten Alfresco-Constraints (`LIST`, `REGEX`, `LENGTH`, `MINMAX`) entsprechen und Validierungsfehler bereits im Formular abfangen (`APP.md`, [model-constraints], [constraint-params]).
3. **Fremdeingabe-Validierung auch für Akten-Metadaten:** Analog zu den Round-Trip-Regeln aus `APP.md` gelten auch aus einem Alfresco-Aktenordner übernommene Indexfelder als Fremdeingabe und müssen vor dem Vorbefüllen von RJSF durch denselben `draft-07`-Validator (`customizeValidator()`) laufen.
4. **Zentrale Dateinamen-Sanitisierung:** Der Dateinamen-Generator im Core sollte plattformübergreifend die in Alfresco verbotenen Zeichen (`* " < > \ / ? : |`) sowie abschließende Punkte und Leerzeichen entfernen ([search-yaml], [node-model]).

### 5.3 Alfresco im `DmsAdapter`-Vertrag

Der [Adapter](../../packages/adapter-alfresco/src/index.ts) liefert `name`, `isFolder` und `canWrite` im [`DmsContext`](../../packages/shared/src/dms.ts). Bei Dateien mit dem Aspect `nr:managed` liest er zusätzlich `template` aus `nr:templateRepoId` und `nr:templateId`. Der Adapter setzt diese beiden Properties und `nr:renderId` beim Speichern selbst.

Bei einer neuen Version löscht der Adapter geleerte Felder mit `null`, wenn das Schema dieselbe Property für Lesen und Schreiben nennt. Fehlt das Schreibrecht, meldet er `DmsPermissionError`. Scheitert ein Schritt nach dem Schreiben des PDF, enthält `DmsPartialWriteError.stored` die Objekt-ID und die bereits bekannte Version. Die API speichert beide am Render und antwortet mit HTTP 502, `partial: true` und `renderId`. Beim Retry erkennt der Adapter die bereits geschriebene Version am Versionskommentar und kann die Metadaten nachtragen.

Die folgende Tabelle beschreibt mögliche Erweiterungen des Vertrags für Enterprise-DMS.

| Vertrags-Fähigkeit                        | Notwendigkeit aus der Alfresco-Analyse                                                                                                                                                                         | Konkrete Ausprägung im Adapter-Interface                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Delegierter User-Kontext**              | Keine Public-REST-Impersonation im Content Repository; OIDC-Bearer-Passthrough ist Standard ([oidc-props], [oidc-bearer], [ext-auth-warn])                                                                     | Jeder Adapter-Aufruf erhält ein `UserAuthContext`-Objekt (OIDC Access Token / Session-Referenz), nie statische Service-Credentials für Benutzeraktionen                                                            |
| **Pre-Flight-Rechte- & Lock-Prüfung**     | `allowableOperations` und `isLocked` sind direkt am Knoten abfragbar; konkurrierende Edits scheitern mit `409` ([rest-part5], [node-model], [adf-content-svc])                                                 | `getContext(ref)` liefert `{ canCreate, canUpdate, isLocked, containerMetadata, documentMetadata }` vor dem Öffnen der Formular-UI                                                                                 |
| **Getrennte Create- vs. Update-Semantik** | Neuanlage = 1 Request (`multipart/form-data`); Update = 2 nicht-atomare Requests (`PUT /content` + `PUT /nodes/{id}` mit Read-Modify-Write für `aspectNames`) ([nodes-ref], [overwrite-issue], [nodes-api-ts]) | `createDocument(...)` (inkl. `autoRename`/Kollisionsstrategie) getrennt von `updateDocumentVersion(...)` (inkl. `majorVersion`, `versionComment`, optional `lockToken` und Kompensationsbehandlung bei Teilfehler) |
| **Optionales pessimistisches Locking**    | `POST /nodes/{id}/lock` (`ALLOW_OWNER_CHANGES`, `EPHEMERAL`, `timeToExpire`) schützt Round-Trip-Sessions ([nodes-api-ts], [lock-perms-schema])                                                                 | Optionale Methoden `acquireLock?(docId, ttlSec)` und `releaseLock?(docId)` — No-Op für DMS ohne Lock-API (z. B. Paperless-ngx)                                                                                     |
| **Event-Ingress-Abstraktion**             | Alfresco liefert AMQP-CloudEvents (`repo.event2`) mit `resource`, `resourceBefore` und `eventGroupId` statt HTTP-Webhooks ([event-model], [repo-props])                                                        | Interner `DmsEvent`-Typ in `pg-boss` entkoppelt die Verarbeitungslogik vom Transport (HTTP-Webhook-Endpoint für d.velop/Paperless vs. AMQP-Bridge für Alfresco)                                                    |

### 5.4 Test- und Entwicklungsbetrieb (CI vs. Feature-Validierung)

Der Referenz-Docker-Compose-Stack für Alfresco Community 26.2 — schnell generierbar über `yo alfresco-docker-installer --acsVersion=26.2 --searchType=opensearch --ram=16` — umfasst Repository, Share, ACA, Transform Core, PostgreSQL, OpenSearch, OpenSearch Dashboards, Batch-Indexer, ActiveMQ und einen NGINX-Proxy ([search-guide]). Laut einer externen Marktübersicht (agorum) erfordert das Docker-Beispiel mindestens **13 GB freien Arbeitsspeicher** (das Hyland-Community-Beispiel dimensioniert **16 GB RAM**) und ist laut Hersteller ausdrücklich nur für Entwicklung, Test und Demo gedacht ([search-guide], [compose-prod-warn], [agorum-ram]). Paperless-ngx bleibt damit klar die effizientere Wahl für automatisierte CI-Pipeline-Tests, während Alfresco Community 26.2 als gezielte lokale Referenzinstanz zur Validierung komplexerer Enterprise-Muster (Aspects, ACLs, OIDC, Locking, Events) dient.

### 5.5 Offene Prüfpunkte für ACS 26.x

Für einen Einsatz mit ACS 26.2 oder 26.3 bleiben fünf Punkte offen.

1. **Public Model API und Folder Rules API am Live-`/api-explorer` exportieren:** Da die vollständigen YAML-Spezifikationen von `alfresco-model.yaml` sowie der in den ACS-7.4-Hinweisen genannten Folder-Rules-Funktionen in den ausgewerteten Quellen nicht vollständig vorlagen, sind die genauen Routen und Antwort-Schemas direkt aus dem mitgelieferten `/api-explorer` der Zielversion abzuziehen ([openapi-list], [rn-7-4], [api-explorer-web], [rn-7-3]).
2. **Constraint-Fehler (`422`) und `null`-Property-Löschung testen:** Verifizieren, welche konkreten `errorKey`-Strings ACS 26.x bei Verstößen gegen `LIST`, `REGEX`, `LENGTH` und `MINMAX` liefert und wie sich das explizite Entfernen einzelner Property-Werte (`null` im `PUT /nodes/{nodeId}`-Body) auf Pflicht- gegenüber optionalen Feldern verhält ([rest-part4], [rest-part6], [model-constraints]).
3. **OIDC-Interoperabilität zwischen Better Auth und Nicht-Keycloak-IdP prüfen:** Das Zusammenspiel von `identity-service.realm=` (leer), `identity-service.client-id.validation.disabled=false`, `audience`-Validierung und `offline_access`-Scopes mit dem konkret beim Kunden eingesetzten IdP end-to-end testen ([oidc-props], [issue-2513]).
4. **ACA-Plugin-Deployment beim Kunden klären:** Vorab abstimmen, ob der Kunde ACA oder ADW einsetzt und ob ein eigenes Angular-Extension-Paket über die kundenseitige Frontend-Build-Pipeline (`project.json` / `provideApplicationExtensions()`) ausgeliefert werden kann ([aca-issue-4393], [aca-lab], [aca-guide], [pristy-ent]).
5. **Container-Digests und ActiveMQ-6-Credentials pinnen:** Beim Aufsetzen einer lokalen 26.x-Testumgebung authentifizierte ActiveMQ-6.2-Zugangsdaten (`ACTIVEMQ_ADMIN_LOGIN`/`PASSWORD` und `SPRING_ACTIVEMQ_USER`/`PASSWORD`) setzen und die Java-Patch-Stände (CVE-2026-114938) der verwendeten Community-Images gegen aktuelle Release-Digests verifizieren ([acs-deploy], [issue-4587]).

## Quellen

### Repositories, Releases & Betrieb

- `repo` — [Alfresco/alfresco-community-repo](https://github.com/Alfresco/alfresco-community-repo): Modulstruktur, Branches, Maven-Repository
- `alfresco-org` — [GitHub: Alfresco Organisation](https://github.com/alfresco): Offizielle Repositories, Lizenzen, archiviertes `alfresco-js-api`
- `repo-props` — [alfresco-community-repo: repository.properties](https://github.com/Alfresco/alfresco-community-repo/blob/master/repository/src/main/resources/alfresco/repository.properties): `repo.event2.*`, `messaging.*`, `cors.*`
- `repo-ci` — [alfresco-community-repo: CI Run](https://github.com/Alfresco/alfresco-community-repo/actions/runs/26508055047): Test-Suites inkl. Keycloak & Auth0
- `issue-4587` — [alfresco-community-repo Issue #4587](https://github.com/Alfresco/alfresco-community-repo/issues/4587): Java-Runtimes in Community-23/26-Images & CVE-2026-114938
- `issue-2513` — [alfresco-community-repo Issue #2513](https://github.com/Alfresco/alfresco-community-repo/issues/2513): OAuth2-Scopes & `offline_access` (Authentik / Non-Keycloak IdPs)
- `issue-4525` — [alfresco-community-repo Issue #4525](https://github.com/Alfresco/alfresco-community-repo/issues/4525): `d:double`-Facetten-Aggregation in ACS 26.2/26.3
- `rn-index` — [Hyland KB: Alfresco Release Notes Community Edition](https://community.hyland.com/kb/articles/1481-welcome-alfresco-release-notes-community-edition): Release-Übersicht inkl. ACS 26.3
- `rn-26-1` — [Alfresco Community Edition 26.1 Release Notes](https://community.hyland.com/discussion/497107/alfresco-community-edition-26-1-release-notes): Java 21, ActiveMQ 6, Event v1 deaktiviert, Solr-Übergang
- `rn-26-2-date` — [Wikipedia: Template Alfresco Version](<https://en.wikipedia.org/wiki/Template:Alfresco_(software)_version>): ACS 26.2 GA (30.07.2026)
- `rn-25-3` — [Alfresco Community Edition 25.3 Release Notes](https://community.hyland.com/kb/articles/1778-alfresco-community-edition-25-3-release-notes): Komponentenversionen & Stack
- `rn-7-4` — [Alfresco Community Edition 7.4 Release Notes](https://community.hyland.com/discussion/124820/alfresco-community-edition-7-4-release-notes): Categories, Tags, Folder-Rules-Hinweis
- `rn-7-3` — [ACS 7.3 Release Notes](https://wiki.crestsolution.com:3443/alfresco-content-services-7-3-release-notes/): Integrierter `/api-explorer` im Community-Image
- `rn-7-2` — [Alfresco Community Edition 7.2 Release Notes](https://community.hyland.com/kb/articles/1787-alfresco-community-edition-7-2-release-notes): `alfresco-extension-inspector`
- `rn-7-1` — [What's New in Alfresco 7.1](https://community.hyland.com/discussion/118063/whats-new-in-alfresco-7-1): Direct Access URLs (Enterprise-only), Search Enterprise, Event Gateway
- `supported-platforms` — [Hyland Docs: Alfresco Supported Platforms](https://docs.hyland.com/r/Current/Alfresco-Supported-Platforms/ggq1770641716544): Kompatibilitätsmatrix (Event SDK 7.3, ADW 7.5 u. a.)
- `community-search` — [Alfresco/alfresco-community-search](https://github.com/Alfresco/alfresco-community-search): Batch-Indexing per Read-Only-JDBC für Elasticsearch/OpenSearch (LGPL-3.0)
- `search-guide` — [Hyland Community: The Definitive Guide to Alfresco Search Community](https://community.hyland.com/discussion/500354/the-definitive-guide-to-alfresco-search-community): ACS 26.2 + OpenSearch Compose-Stack (`--ram=16`)
- `pristy-26` — [Pristy: Pristy Core 26.1 vs. Alfresco Community 26.2](https://pristy.fr/en/comparisons/alfresco-community-26/): Solr-Ablösung & Lizenz-Einordnung
- `pristy-search` — [Jeci: Pristy Search Services](https://jeci.fr/en/project/pristy-search-services/): Hintergrund zur Solr-Entfernung ab 26.2
- `pristy-ent` — [Pristy: Pristy vs. Alfresco Enterprise](https://pristy.fr/en/comparisons/alfresco-enterprise/): Abgrenzung Enterprise-Funktionen (ADW, Cluster, Sync, Governance)
- `acs-deploy` — [Alfresco/acs-deployment Releases](https://github.com/Alfresco/acs-deployment/releases): ActiveMQ-6.2-Authentifizierung Pflicht ab ACS 26
- `acs-packaging` — [Alfresco/acs-community-packaging](https://github.com/Alfresco/acs-community-packaging): Docker-Images & Packaging
- `docker-installer` — [Alfresco/alfresco-docker-installer](https://github.com/Alfresco/alfresco-docker-installer/blob/master/README.md?plain=1): Compose-Generator für ACS 6.1–26.2
- `compose-prod-warn` — [Alfresco/acs-packaging: Creating a T-Engine](https://github.com/Alfresco/acs-packaging/blob/master/docs/creating-a-t-engine.md): Docker Compose nicht für Produktion empfohlen
- `agorum-ram` — [agorum: Open-Source-DMS-Vergleich](https://www.agorum.com/blog/open-source-dms-vergleich-fuer-organisationen): ACS 26.2 Docker-Beispiel >= 13 GB RAM, Test/Demo
- `inprocess-sdk` — [Alfresco/alfresco-sdk](https://github.com/Alfresco/alfresco-sdk): In-Process Maven SDK (v4.17.0)

### REST API v1, Auth, Locking, Versionierung & Suche

- `api-explorer-repo` — [Alfresco/rest-api-explorer](https://github.com/Alfresco/rest-api-explorer): OpenAPI-Repository
- `api-explorer-web` — [Alfresco Online REST API Explorer](https://api-explorer.alfresco.com/): Core, Search, Model, Workflow APIs
- `core-yaml` — [rest-api-explorer: alfresco-core.yaml](https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-core.yaml): Core API Base-Path & Query-Parameter
- `search-yaml` — [rest-api-explorer: alfresco-search.yaml](https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-search.yaml): `POST /search`, `SearchRequest`, `searchAfterToken`, `Node`-Regex
- `search-sql-yaml` — [rest-api-explorer: alfresco-search-sql.yaml](https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-search-sql.yaml): Search SQL API (Insight Engine)
- `openapi-list` — [python-alfresco-api: Package Developer's Guide](https://github.com/stevereiner/python-alfresco-api/blob/master/docs/PACKAGE_DEVELOPERS_GUIDE.md): Übersicht der 7 OpenAPI-YAMLs inkl. `alfresco-model.yaml`
- `model-rest-mvn` — [Maven: org.alfresco:alfresco-model-rest-api](https://mvnrepository.com/artifact/org.alfresco/alfresco-model-rest-api/6.1-M2): Model REST API Artefakt
- `rest-guide` — [Alfresco Docs: REST API Guide](https://github.com/Alfresco/docs-alfresco/blob/master/content-services/latest/develop/rest-api-guide/index.md): Bevorzugte Remote-API, Aliase `-root-`/`-shared-`/`-my-`/`-me-`, Tickets
- `rest-10-things` — [Hyland Blog: V1 REST API — 10 Things You Should Know](https://connect.hyland.com/t5/alfresco-blog/v1-rest-api-10-things-you-should-know/ba-p/119579): Tickets, Paging, `orderBy`, `where`
- `oidc-props` — [Hyland Docs: Identity Service Configuration Properties](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.5/Alfresco-Content-Services/Administer/Manage-Security/Authentication-and-sync/How-is-Alfresco-Office-Services-related-to-external-authentication/Configure-Identity-Service/Identity-Service-configuration-properties): OIDC-Support ab ACS 23.2 & Properties
- `ais-keycloak` — [aborroy/alfresco-identity-service-to-keycloak](https://github.com/aborroy/alfresco-identity-service-to-keycloak): Migration von AIS 2.0 (EOL) auf Keycloak
- `oidc-bearer` — [PyPI: python-alfresco-mcp-server](https://pypi.org/project/python-alfresco-mcp-server/): Bearer/OIDC Auth via `identity-service`
- `auth-impl` — [alfresco-remote-api: AuthenticationsImpl.java](https://github.com/Alfresco/alfresco-remote-api/blob/master/src/main/java/org/alfresco/rest/api/impl/AuthenticationsImpl.java): Ticket-API (`POST`, `GET/DELETE /tickets/-me-`), Statuscodes, `RemoteUserMapper`
- `tickets-doc` — [Hyland Docs: Tickets (ACS 26.2)](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.2/Alfresco-Content-Services/Develop/REST-API-Guide/Things-to-Know-Before-You-Start/Tickets): Base64-Tickets & Bearer-Tokens
- `single-ticket` — [Hyland Docs: Configure Multiple Tickets](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services-Community-Edition/25.1/Alfresco-Content-Services-Community-Edition/Administer/Manage-Security/Authorization/Implementation-and-services/Authentication-service/Configure-multiple-tickets-for-authentication): `authentication.ticket.useSingleTicketPerUser`
- `ticket-ttl` — [Stack Overflow: Alfresco Ticket Validity](https://stackoverflow.com/questions/7426878/alfresco-ticket-validity): Standard-Lebensdauer `P1H`
- `ext-auth-warn` — [Nick Burch: Alfresco External Auth Header Warning](https://gagravarr.livejournal.com/145561.html): Sicherheitsrisiko von Proxy-Headern (`X-Alfresco-*`)
- `aps-impersonation` — [Alfresco Docs: Process Services REST API](https://github.com/alfresco/docs-alfresco/blob/master/process-services/latest/develop/rest-api.md): Abgrenzung Impersonation (nur Process Services)
- `nodes-java` — [alfresco-client-sdk: NodesAPI.java](https://github.com/Alfresco/alfresco-client-sdk/blob/master/client-java/alfresco-java-client/src/main/java/com/alfresco/client/api/core/NodesAPI.java): Node-Endpunkte, Query-Parameter, `updateNodeContent`, `unlockNode`
- `nodes-ref` — [alfresco-api-php-client: NodesApi.md](https://github.com/rhuanbarreto/alfresco-api-php-client/blob/master/docs/Api/NodesApi.md): Multipart-Upload, `d:content`/`d:category`-Limit, `aspectNames` Read-Modify-Write
- `rest-part3` — [Hyland Blog: V1 REST API Part 3 — Creating Nodes](https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-3-creating-nodes/bc-p/142262): Node-Anlage & Permissions-Update
- `rest-part4` — [Hyland Blog: V1 REST API Part 4 — Managing Nodes](https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-4-managing-nodes/ba-p/143466): Partielles `PUT` & automatische Aspects
- `rest-part5` — [Hyland Blog: V1 REST API Part 5 — Versioning & Locking](https://community.hyland.com/discussion/143818/v1-rest-api-part-5-versioning-locking): Versionierung, Unlock & `409 Conflict`
- `rest-part6` — [Hyland Blog: V1 REST API Part 6 — Associations](https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-6-associations/ba-p/144710): Peer-/Child-Assoziationen (`/targets`)
- `overwrite-issue` — [Hyland Forum: Overwrite doesn't update properties](https://connect.hyland.com/t5/alfresco-forum/rest-api-creating-node-with-quot-overwrite-quot-option-doesn-t/td-p/101826): `overwrite` aktualisiert nur Inhalt/Version
- `versions-api` — [acs-rest-api-java-client: VersionsApi.md](https://github.com/gravitonian/acs-rest-api-java-client/blob/master/docs/VersionsApi.md): Versions-Endpunkte (`GET`/`DELETE`, `/content`, `/revert`)
- `lock-perms-schema` — [Ballerina Alfresco Connector Docs](https://central.ballerina.io/ballerinax/alfresco/latest): `NodeBodyLock` (`timeToExpire`, `lifetime`, `type`) & `PermissionsInfo`
- `perms-doc` — [Hyland Docs: Getting and Setting Permissions](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/25.1/Alfresco-Content-Services/Develop/Out-of-Process-Extension-Points/REST-API-Java-Wrapper/Managing-Folders-and-Files/Getting-and-Setting-Permissions-for-a-Folder-or-File): Standardrollen in `settable`
- `adf-content-svc` — [ADF Docs: ContentService](https://www.alfresco.com/abn/adf/docs/core/services/content.service/): `allowableOperations`
- `adf-nodes` — [alfresco-ng2-components: nodes-api.service.md](https://github.com/Alfresco/alfresco-ng2-components/blob/develop/docs/core/services/nodes-api.service.md): `checkoutNode` / `cancelCheckoutNode` (`ACS-12332`)
- `js-api-archived` — [Alfresco/alfresco-js-api Issue #97](https://github.com/Alfresco/alfresco-js-api/issues/97): Archivierung am 11.06.2025
- `js-api-migrated` — [Hyland Forum: alfresco-js-api archived](https://puspr69493.lithium.com/t5/alfresco-forum/alfresco-js-api-is-archived-how-can-i-integrate-a-client-api/m-p/21063): Umzug in `alfresco-ng2-components`
- `node-model` — [alfresco-js-api: Node.md](https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/docs/Node.md): `Node`-Datenmodell
- `nodes-api-ts` — [alfresco-js-api: nodes.api.ts](https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/api/nodes.api.ts): `lockNode`, `updateNodeContent`, `aspectNames`-Hinweis
- `sites-api-ts` — [alfresco-js-api: sites.api.ts](https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/api/sites.api.ts): Sites & Container
- `site-members` — [Hyland Forum: Site Members via REST API](https://connect.hyland.com/t5/alfresco-forum/how-to-get-assigned-groups-for-a-site-and-list-of-members-in-a/m-p/137743): `/sites/{siteId}/members`
- `err-400` — [Hyland Forum: HTTP 400 InvalidApiArgument](https://connect.hyland.com/t5/alfresco-forum/alfresco-5-0-3-rest-api-authentication-is-resulting-in-invalid/td-p/10867): Error-Struktur 400
- `err-401` — [Hyland Forum: HTTP 401 Authentication Error](https://community.hyland.com/t5/alfresco-forum/authentication-error/td-p/107311): Basic/Bearer 401
- `err-403` — [acs-community-packaging Issue #227](https://github.com/Alfresco/acs-community-packaging/issues/227): HTTP 403 Upload-Berechtigung
- `err-404` — [Hyland Forum: HTTP 404 & Network `-default-`](https://connect.hyland.com/t5/alfresco-forum/the-entity-with-id-alfresco-api-demo-was-not-found/td-p/77318): `-default-` Netzwerk-Alias & 404
- `err-500` — [Hyland Forum: HTTP 500 ApiDefault](https://community.hyland.com/t5/alfresco-forum/alfresco-5-2-cannot-list-user-with-the-rest-api/td-p/128151): Maskierter `stackTrace` in Error-Antworten

### Content Model, CMIS 1.1, UI-Extensions & Events

- `content-models` — [Alfresco Docs: Content Models](https://www.alfresco.com/abn/process-automation/docs/model/content-models/): Typen, Aspects, Property-Datentypen `d:*`
- `model-datatypes` — [Hyland Docs: Defining and Deploying Content Models](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.4/Alfresco-Content-Services/Develop/In-Process-Platform-Extension-Points/Content-Model-Extension-Point/Defining-and-Deploying): `d:noderef`, `d:encrypted`, `d:datetime`
- `model-constraints` — [Hyland Blog: Content Model Constraints](https://community.hyland.com/t5/alfresco-blog/content-model-constraints/ba-p/150898): Built-in Constraints `LIST`, `REGEX`, `LENGTH`, `MINMAX`
- `constraint-params` — [Content Model Validator Reference](https://www.skillsdirectory.com/skills/aborroy-content-model-validator): Constraint-Parameter `minLength`/`maxLength`, `minValue`/`maxValue`
- `type-vs-aspect` — [Stack Overflow: Type vs. Aspect in Alfresco](https://stackoverflow.com/questions/4077039/what-is-type-and-aspect-in-alfresco): Single Type + Multi-Aspect-Komposition inkl. Ordner-Aspects
- `mltext-solr` — [dbi services: Documents Not Searchable When Uploaded via REST API](https://www.dbi-services.com/blog/alfresco-documents-not-searchable-when-uploaded-via-rest-api/): `sys:locale`, `d:mltext` & Solr Cross-Locale-Falle
- `tmdq-mltext` — [Hyland Docs: Transactional Metadata Query — Other Operators](https://docs.hyland.com/r/Alfresco/Alfresco-Search-Enterprise/5.0/Alfresco-Search-Enterprise/Configure/Transactional-metadata-query/Other-operators?contentId=EwvMz7Z7VlfqLiTLkTdQlw): `IS NULL`, Multi-Valued & `d:mltext`-Sortierung
- `tmdq-dbafts` — [beCPG Docs: Alfresco `db-afts`](https://www.becpg.net/docs/en/development/API.html): Transaktionale Suche (`db-afts`)
- `mltext-pitfall` — [Stack Overflow: `d:mltext` Caching-Falle](https://stackoverflow.com/questions/4387367/how-to-prevent-alfresco-webscript-response-caching): Lokalisierte Werte je Client-Sprache
- `dict-api` — [Hyland Community: Retrieve Aspect & Type Definitions](https://community.hyland.com/discussion/96767/retrieve-all-aspect-and-type-definitions-from-alfresco-repository-via-rest-api): Legacy `/alfresco/service/api/dictionary`
- `dict-filter` — [Stack Overflow: Custom Models via Dictionary REST API](https://stackoverflow.com/questions/44071051/get-only-custom-models-in-alfresco-community-using-rest-api): Fehlende serverseitige Modell-Filterung
- `cmm-private` — [Hyland Forum: CMM Private Endpoint](https://connect.hyland.com/t5/alfresco-forum/troubleshooting-models-in-alfresco-share/m-p/28957): `/private/alfresco/versions/1/cmm`
- `cmis-aspects` — [Hyland Docs: CMIS 1.1 Browser Binding — Using Aspects (ACS 26.1)](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.1/Alfresco-Content-Services/Develop/Reference/CMIS-API/Getting-Started-with-the-Browser-Binding-JSON/Using-Aspects): Aspects als CMIS Secondary Types
- `cmis-overview` — [Hyland Docs: CMIS API (ACS 25.1)](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/25.1/Alfresco-Content-Services/Develop/Reference/CMIS-API): Browser Binding & Append
- `cmis-browser` — [Angel Borroy: Using CMIS Browser Protocol](https://angelborroy.wordpress.com/2019/06/03/using-cmis-browser-protocol/): `cmisselector`, `cmisaction`, `succinct=true`
- `cmis-prefixes` — [Hyland Forum: Custom Aspect Properties in CMIS 1.1](https://community.hyland.com/t5/alfresco-forum/not-able-to-set-custom-aspect-property-on-document/td-p/67324): Typ-Präfixe `D:` und Aspect-Präfixe `P:`
- `cmis-spec` — [OASIS CMIS Specification](https://docs.oasis-open.org/cmis/CMIS/v1.0/cmis-spec-v1.0.html): Private Working Copy, Multi-Valued ohne `null`, Constraints
- `cmis-pwc-blog` — [Stack Overflow: Check-out / Check-in via CMIS vs. Slingshot](https://stackoverflow.com/questions/39203391/how-to-checkout-and-checkin-any-document-outside-alfresco-using-rest-api): PWC-Workflow über CMIS
- `aca-releases` — [Alfresco/alfresco-content-app Releases](https://github.com/Alfresco/alfresco-content-app/releases): ACA Releases 7.2–9.0
- `aca-schema` — [alfresco-content-app: extension.schema.json](https://github.com/Alfresco/alfresco-content-app/blob/develop/extension.schema.json): JSON-Schema für `actions`, `routes`, `rules`, `features`
- `aca-ext-docs` — [alfresco-content-app: extensibility-features.md](https://github.com/Alfresco/alfresco-content-app/blob/develop/docs/extending/extensibility-features.md): Extension-Points & `/src/assets/plugins/`
- `aca-reg` — [alfresco-content-app: registration.md](https://github.com/Alfresco/alfresco-content-app/blob/develop/docs/extending/registration.md): `ExtensionService` Evaluatoren & Guards
- `aca-issue-4393` — [alfresco-content-app Issue #4393](https://github.com/Alfresco/alfresco-content-app/issues/4393): `projects/aca-content/assets` & `project.json`
- `aca-guide` — [aborroy/aiup-alfresco: aca-extension.md](https://github.com/aborroy/aiup-alfresco/blob/main/commands/aca-extension.md): Moderne ACA-7.5-Extensions (`provideExtensions`, synchrone Evaluatoren, `parameters: []`, NgRx Effects)
- `aca-lab` — [aborroy/alfresco-agents-lab-clive: add-action-to-aca.md](https://github.com/aborroy/alfresco-agents-lab-clive/blob/main/lab-material/add-action-to-aca.md): Beispiel-Plugin (`contextMenu`, `toolbar`, `viewer`)
- `aca-evaluators` — [Alfresco Docs: Custom Actions & Evaluators](https://www.alfresco.com/abn/process-automation/docs/model/interfaces/): Eingebaute Evaluatoren (`app.selection.*`, `app.navigation.folder.canCreate`, `selection.files.*`)
- `aca-custom-rule` — [Jeci Blog: Custom Rule Evaluator in ACA](https://jeci.fr/en/blog/2021/0611-limiter-creation-site/): Eigener `RuleContext`-Evaluator
- `share-repo` — [Alfresco/alfresco-community-share](https://github.com/Alfresco/alfresco-community-share): Alfresco Share (`share.war`)
- `share-eol` — [Hyland Forum: Share UI Deprecation](https://puspr69493.lithium.com/t5/alfresco-forum/is-alfresco-planning-to-deprecate-share-ui/m-p/122305): Strategischer Status von Share vs. ADF/ACA/ADW
- `event-model` — [Alfresco/acs-event-model](https://github.com/Alfresco/acs-event-model): CloudEvents 1.0 (`RepoEvent`, `EventData`, `NodeResource`, `resourceBefore`)
- `java-sdk` — [Alfresco/alfresco-java-sdk](https://github.com/Alfresco/alfresco-java-sdk/blob/develop/README.md): Out-of-Process SDK (REST & Event API, ActiveMQ, Event Gateway)
- `event-gw-client` — [alfresco-java-sdk: Event Gateway Client](https://github.com/Alfresco/alfresco-java-sdk/blob/develop/alfresco-acs-java-rest-api/alfresco-acs-java-rest-api-lib/alfresco-event-gateway-api-client/README.md): `SubscriptionsApi` (`/v1/subscriptions`)
- `event-gw-archive` — [AlfrescoArchive/alfresco-event-gateway](https://github.com/AlfrescoArchive/alfresco-event-gateway): Archiviertes Event Gateway (Community Single-Topic `alfresco.events.allEvents`)
- `runas-doc` — [Hyland Docs: Scheduled Jobs / `AuthenticationUtil.runAs`](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.2/Alfresco-Content-Services/Develop/In-Process-Platform-Extension-Points/Scheduled-Jobs): Serverseitiges `runAs`
- `policies-postcommit` — [Hyland Community: Behavior Execution OnCommit](https://community.hyland.com/discussion/258018/behavior-execution-oncommit-and-not-beforecommit/p1): `NodeServicePolicies` & Action Service Post-Commit

[repo]: https://github.com/Alfresco/alfresco-community-repo
[alfresco-org]: https://github.com/alfresco
[repo-props]: https://github.com/Alfresco/alfresco-community-repo/blob/master/repository/src/main/resources/alfresco/repository.properties
[repo-ci]: https://github.com/Alfresco/alfresco-community-repo/actions/runs/26508055047
[issue-4587]: https://github.com/Alfresco/alfresco-community-repo/issues/4587
[issue-2513]: https://github.com/Alfresco/alfresco-community-repo/issues/2513
[issue-4525]: https://github.com/Alfresco/alfresco-community-repo/issues/4525
[api-explorer-repo]: https://github.com/Alfresco/rest-api-explorer
[core-yaml]: https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-core.yaml
[search-yaml]: https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-search.yaml
[search-sql-yaml]: https://github.com/Alfresco/rest-api-explorer/blob/master/src/main/webapp/definitions/alfresco-search-sql.yaml
[api-explorer-web]: https://api-explorer.alfresco.com/
[aca-releases]: https://github.com/Alfresco/alfresco-content-app/releases
[aca-schema]: https://github.com/Alfresco/alfresco-content-app/blob/develop/extension.schema.json
[aca-ext-docs]: https://github.com/Alfresco/alfresco-content-app/blob/develop/docs/extending/extensibility-features.md
[aca-reg]: https://github.com/Alfresco/alfresco-content-app/blob/develop/docs/extending/registration.md
[aca-issue-4393]: https://github.com/Alfresco/alfresco-content-app/issues/4393
[aca-guide]: https://github.com/aborroy/aiup-alfresco/blob/main/commands/aca-extension.md
[aca-lab]: https://github.com/aborroy/alfresco-agents-lab-clive/blob/main/lab-material/add-action-to-aca.md
[aca-evaluators]: https://www.alfresco.com/abn/process-automation/docs/model/interfaces/
[aca-custom-rule]: https://jeci.fr/en/blog/2021/0611-limiter-creation-site/
[adf-nodes]: https://github.com/Alfresco/alfresco-ng2-components/blob/develop/docs/core/services/nodes-api.service.md
[adf-content-svc]: https://www.alfresco.com/abn/adf/docs/core/services/content.service/
[js-api-archived]: https://github.com/Alfresco/alfresco-js-api/issues/97
[js-api-migrated]: https://puspr69493.lithium.com/t5/alfresco-forum/alfresco-js-api-is-archived-how-can-i-integrate-a-client-api/m-p/21063
[node-model]: https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/docs/Node.md
[nodes-api-ts]: https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/api/nodes.api.ts
[sites-api-ts]: https://github.com/Alfresco/alfresco-js-api/blob/develop/src/api/content-rest-api/api/sites.api.ts
[share-repo]: https://github.com/Alfresco/alfresco-community-share
[share-eol]: https://puspr69493.lithium.com/t5/alfresco-forum/is-alfresco-planning-to-deprecate-share-ui/m-p/122305
[community-search]: https://github.com/Alfresco/alfresco-community-search
[search-guide]: https://community.hyland.com/discussion/500354/the-definitive-guide-to-alfresco-search-community
[pristy-26]: https://pristy.fr/en/comparisons/alfresco-community-26/
[pristy-search]: https://jeci.fr/en/project/pristy-search-services/
[pristy-ent]: https://pristy.fr/en/comparisons/alfresco-enterprise/
[event-model]: https://github.com/Alfresco/acs-event-model
[java-sdk]: https://github.com/Alfresco/alfresco-java-sdk/blob/develop/README.md
[event-gw-client]: https://github.com/Alfresco/alfresco-java-sdk/blob/develop/alfresco-acs-java-rest-api/alfresco-acs-java-rest-api-lib/alfresco-event-gateway-api-client/README.md
[event-gw-archive]: https://github.com/AlfrescoArchive/alfresco-event-gateway
[acs-deploy]: https://github.com/Alfresco/acs-deployment/releases
[acs-packaging]: https://github.com/Alfresco/acs-community-packaging
[docker-installer]: https://github.com/Alfresco/alfresco-docker-installer/blob/master/README.md?plain=1
[compose-prod-warn]: https://github.com/Alfresco/acs-packaging/blob/master/docs/creating-a-t-engine.md
[agorum-ram]: https://www.agorum.com/blog/open-source-dms-vergleich-fuer-organisationen
[inprocess-sdk]: https://github.com/Alfresco/alfresco-sdk
[rn-index]: https://community.hyland.com/kb/articles/1481-welcome-alfresco-release-notes-community-edition
[rn-26-1]: https://community.hyland.com/discussion/497107/alfresco-community-edition-26-1-release-notes
[rn-26-2-date]: https://en.wikipedia.org/wiki/Template:Alfresco_(software)_version
[rn-25-3]: https://community.hyland.com/kb/articles/1778-alfresco-community-edition-25-3-release-notes
[rn-7-4]: https://community.hyland.com/discussion/124820/alfresco-community-edition-7-4-release-notes
[rn-7-3]: https://wiki.crestsolution.com:3443/alfresco-content-services-7-3-release-notes/
[rn-7-2]: https://community.hyland.com/kb/articles/1787-alfresco-community-edition-7-2-release-notes
[rn-7-1]: https://community.hyland.com/discussion/118063/whats-new-in-alfresco-7-1
[supported-platforms]: https://docs.hyland.com/r/Current/Alfresco-Supported-Platforms/ggq1770641716544
[oidc-props]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.5/Alfresco-Content-Services/Administer/Manage-Security/Authentication-and-sync/How-is-Alfresco-Office-Services-related-to-external-authentication/Configure-Identity-Service/Identity-Service-configuration-properties
[ais-keycloak]: https://github.com/aborroy/alfresco-identity-service-to-keycloak
[oidc-bearer]: https://pypi.org/project/python-alfresco-mcp-server/
[auth-impl]: https://github.com/Alfresco/alfresco-remote-api/blob/master/src/main/java/org/alfresco/rest/api/impl/AuthenticationsImpl.java
[tickets-doc]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.2/Alfresco-Content-Services/Develop/REST-API-Guide/Things-to-Know-Before-You-Start/Tickets
[single-ticket]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services-Community-Edition/25.1/Alfresco-Content-Services-Community-Edition/Administer/Manage-Security/Authorization/Implementation-and-services/Authentication-service/Configure-multiple-tickets-for-authentication
[ticket-ttl]: https://stackoverflow.com/questions/7426878/alfresco-ticket-validity
[rest-guide]: https://github.com/Alfresco/docs-alfresco/blob/master/content-services/latest/develop/rest-api-guide/index.md
[rest-10-things]: https://connect.hyland.com/t5/alfresco-blog/v1-rest-api-10-things-you-should-know/ba-p/119579
[nodes-java]: https://github.com/Alfresco/alfresco-client-sdk/blob/master/client-java/alfresco-java-client/src/main/java/com/alfresco/client/api/core/NodesAPI.java
[nodes-ref]: https://github.com/rhuanbarreto/alfresco-api-php-client/blob/master/docs/Api/NodesApi.md
[rest-part3]: https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-3-creating-nodes/bc-p/142262
[rest-part4]: https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-4-managing-nodes/ba-p/143466
[rest-part5]: https://community.hyland.com/discussion/143818/v1-rest-api-part-5-versioning-locking
[rest-part6]: https://community.hyland.com/t5/alfresco-blog/v1-rest-api-part-6-associations/ba-p/144710
[overwrite-issue]: https://connect.hyland.com/t5/alfresco-forum/rest-api-creating-node-with-quot-overwrite-quot-option-doesn-t/td-p/101826
[versions-api]: https://github.com/gravitonian/acs-rest-api-java-client/blob/master/docs/VersionsApi.md
[lock-perms-schema]: https://central.ballerina.io/ballerinax/alfresco/latest
[perms-doc]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/25.1/Alfresco-Content-Services/Develop/Out-of-Process-Extension-Points/REST-API-Java-Wrapper/Managing-Folders-and-Files/Getting-and-Setting-Permissions-for-a-Folder-or-File
[cmis-aspects]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.1/Alfresco-Content-Services/Develop/Reference/CMIS-API/Getting-Started-with-the-Browser-Binding-JSON/Using-Aspects
[cmis-overview]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/25.1/Alfresco-Content-Services/Develop/Reference/CMIS-API
[cmis-browser]: https://angelborroy.wordpress.com/2019/06/03/using-cmis-browser-protocol/
[cmis-prefixes]: https://community.hyland.com/t5/alfresco-forum/not-able-to-set-custom-aspect-property-on-document/td-p/67324
[cmis-spec]: https://docs.oasis-open.org/cmis/CMIS/v1.0/cmis-spec-v1.0.html
[cmis-pwc-blog]: https://stackoverflow.com/questions/39203391/how-to-checkout-and-checkin-any-document-outside-alfresco-using-rest-api
[content-models]: https://www.alfresco.com/abn/process-automation/docs/model/content-models/
[model-datatypes]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.4/Alfresco-Content-Services/Develop/In-Process-Platform-Extension-Points/Content-Model-Extension-Point/Defining-and-Deploying
[model-constraints]: https://community.hyland.com/t5/alfresco-blog/content-model-constraints/ba-p/150898
[constraint-params]: https://www.skillsdirectory.com/skills/aborroy-content-model-validator
[mltext-solr]: https://www.dbi-services.com/blog/alfresco-documents-not-searchable-when-uploaded-via-rest-api/
[tmdq-mltext]: https://docs.hyland.com/r/Alfresco/Alfresco-Search-Enterprise/5.0/Alfresco-Search-Enterprise/Configure/Transactional-metadata-query/Other-operators?contentId=EwvMz7Z7VlfqLiTLkTdQlw
[tmdq-dbafts]: https://www.becpg.net/docs/en/development/API.html
[type-vs-aspect]: https://stackoverflow.com/questions/4077039/what-is-type-and-aspect-in-alfresco
[mltext-pitfall]: https://stackoverflow.com/questions/4387367/how-to-prevent-alfresco-webscript-response-caching
[dict-api]: https://community.hyland.com/discussion/96767/retrieve-all-aspect-and-type-definitions-from-alfresco-repository-via-rest-api
[dict-filter]: https://stackoverflow.com/questions/44071051/get-only-custom-models-in-alfresco-community-using-rest-api
[cmm-private]: https://connect.hyland.com/t5/alfresco-forum/troubleshooting-models-in-alfresco-share/m-p/28957
[openapi-list]: https://github.com/stevereiner/python-alfresco-api/blob/master/docs/PACKAGE_DEVELOPERS_GUIDE.md
[model-rest-mvn]: https://mvnrepository.com/artifact/org.alfresco/alfresco-model-rest-api/6.1-M2
[runas-doc]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/26.2/Alfresco-Content-Services/Develop/In-Process-Platform-Extension-Points/Scheduled-Jobs
[policies-postcommit]: https://community.hyland.com/discussion/258018/behavior-execution-oncommit-and-not-beforecommit/p1
[ext-auth-warn]: https://gagravarr.livejournal.com/145561.html
[aps-impersonation]: https://github.com/alfresco/docs-alfresco/blob/master/process-services/latest/develop/rest-api.md
[site-members]: https://connect.hyland.com/t5/alfresco-forum/how-to-get-assigned-groups-for-a-site-and-list-of-members-in-a/m-p/137743
[err-400]: https://connect.hyland.com/t5/alfresco-forum/alfresco-5-0-3-rest-api-authentication-is-resulting-in-invalid/td-p/10867
[err-401]: https://community.hyland.com/t5/alfresco-forum/authentication-error/td-p/107311
[err-403]: https://github.com/Alfresco/acs-community-packaging/issues/227
[err-404]: https://connect.hyland.com/t5/alfresco-forum/the-entity-with-id-alfresco-api-demo-was-not-found/td-p/77318
[err-500]: https://community.hyland.com/t5/alfresco-forum/alfresco-5-2-cannot-list-user-with-the-rest-api/td-p/128151
