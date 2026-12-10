# Paperless-ngx Integration und Architektur-Analyse (`packages/adapter-paperless`)

Paperless-ngx (`paperless-ngx/paperless-ngx`, aktuell Release-Serie v3.5.x, REST API v10) dient in unserem Git-basierten Typst-Template-Management als leichtgewichtiges Referenz-DMS für die lokale Entwicklung und automatisierte CI-Integrationstests (`docs/integration/README.md`, [api-docs], [changelog]). Die Analyse der Codebasis, der REST-API und der Archivierungs-Pipeline liefert drei verbindliche Architektur-Befunde für unsere DMS-neutrale Datenstruktur (`schema.json`, `payload.json`) und den Adapter-Vertrag (`packages/adapter-paperless`): Erstens verarbeitet Paperless-ngx Dokument-Uploads (und Dateiversionen) **asynchron über Celery-Tasks**, weshalb der Adapter ein kontrolliertes Task-Polling kapseln muss, um das synchrone Speicherverhalten des Cores zu wahren ([api-docs], [consumer-py]). Zweitens birgt die standardmäßige OCRmyPDF-/Ghostscript-Archivierung (`PDF/A-2b`) ein hohes Risiko, die in unseren Typst-PDF/A-3b-Dokumenten eingebetteten Dateien (`payload.json`, `schema.json`, `manifest.json`) in der Archivkopie zu entfernen; ein verlustfreier Round-Trip erfordert zwingend Downloads über `?original=true` sowie eine bewusste Konfiguration von `PAPERLESS_ARCHIVE_FILE_GENERATION` (`APP.md`, [consumer-py], [issue-4724], [disc-3063], [pdfa-wiki]). Drittens fehlen Paperless-ngx im Vergleich zu Alfresco Community sowohl native OIDC-Bearer-Authentifizierung an den REST-Endpunkten als auch ein Frontend-Plugin-System, während Custom Fields harte Typ-, Längen- (128 Zeichen bei `string`) und Kardinalitätsgrenzen (kein Multi-Value) erzwingen ([alfresco-aca-schema], [models-py], [disc-12677], [disc-8354]).

Gegenüber d.velop documents (erste Enterprise-Zielintegration, aktuell nur manuell testbar) und Alfresco Community (Feature-Referenz für komplexe Enterprise-ECM-Konzepte, deren Docker-Compose-Teststack laut Hersteller und Community-Installer mindestens 13–16 GB RAM voraussetzt) bietet Paperless-ngx v3 einen deutlich schlankeren Docker-Compose-Betrieb (`docs/integration/README.md`, [agorum-ram], [alfresco-search-guide]). Zwar existiert kein offizieller Ressourcen-Benchmark für Paperless-ngx v3, doch dokumentierte Community-Messungen per `docker stats` zeigen im Basisbetrieb ohne Tika rund 760 MiB RAM für Webserver, PostgreSQL und Broker (solange keine ressourcenintensive Tesseract-OCR auf großen Scans läuft) — ideal für deterministische CI-Runner mit `PAPERLESS_OCR_MODE=off` ([reddit-ram], [ocrskill]). Diese Dokumentation erfasst sämtliche relevanten Endpunkte, Datenmodelle, Authentifizierungs- und Berechtigungsregeln, PDF/A-3b-Schutzmechanismen, Integrationskanäle sowie den CI-Betrieb und leitet daraus konkrete Anforderungen an `schema.json`, eine entkoppelte Mapping-Schicht und das `DmsAdapter`-Interface ab.

---

## 1. Repository-Analyse und Systemarchitektur

Das Open-Source-Repository `paperless-ngx/paperless-ngx` steht unter der **GPL-3.0-Lizenz**, verzeichnet rund 49.100 GitHub-Stars (3.500 Forks) und befindet sich in der **Major-Version 3.x** (jüngste dokumentierte Stände bis **v3.5.1**; ein direktes Upgrade von v2.x auf v3 setzt zwingend den Zwischenschritt über v2.20.15 voraus) ([changelog], [setup-docs], [licenses-csv], [migration-v3]). Die Anwendung kombiniert ein Django-Backend mit einer Angular-Single-Page-Application und einem asynchronen Celery-Worker-Ökosystem, das im offiziellen Container-Image durch `s6-overlay` gebündelt auf Port `8000` betrieben wird ([disc-12677], [webhooks-py], [dockerfile]).

| Schicht                   | Technologie / Stand in Paperless-ngx v3.x                                                                                                                                 | Architektur-Relevanz für Dev, CI und Adapter                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Basis-Image & Runtime** | `ghcr.io/astral-sh/uv:0.13.10-python3.14-trixie-slim`, Python 3.14, `s6-overlay` 3.2.2.0 ([dockerfile])                                                                   | Multi-Prozess-Container (`/init`) bündelt Webserver, Consumer, Celery-Worker und Beat-Scheduler ([dockerfile], [troubleshoot-docs]).               |
| **Webserver & API**       | Django + Django REST Framework (DRF), **Granian** ASGI-Server (`_granian.serve`, `uvloop` auf Bare-Metal) ([changelog], [disc-14652], [disc-14538])                       | OpenAPI-3-Schema via `drf-spectacular` (`/api/schema/`); API-Versionierung per `Accept`-Header (v9/v10) ([api-docs], [disc-10824]).                |
| **Frontend**              | Standard-Angular-SPA (`node:24-trixie-slim`, `pnpm`) ([disc-12677], [dockerfile], [dev-docs])                                                                             | Kein dynamisches UI-Plugin- oder Kontextmenü-System vorhanden ([disc-12677], [disc-12799]).                                                        |
| **Datenbank**             | PostgreSQL 18 (empfohlen), SQLite oder MariaDB; `PAPERLESS_DBENGINE` ab v3 Pflicht ([setup-docs], [migration-v3], [compose-pg])                                           | Read-Caching über `django-cachalot` in Valkey/Redis; externe DB-Eingriffe erfordern `invalidate_cachalot` ([admin-md], [disc-8478]).               |
| **Broker & Task-Queue**   | Celery + **Valkey 9** (`valkey/valkey:9-alpine`, Redis-kompatibel) ([webhooks-py], [compose-pg], [compose-sqlite])                                                        | Dokument-Uploads, Bulk-Edits und Webhooks laufen asynchron über Celery ([api-docs], [changelog], [webhooks-py]).                                   |
| **Volltextsuche**         | **Tantivy** (ersetzt Whoosh ab v3.0) ([api-docs], [migration-v3])                                                                                                         | Neue Feldpfad-Syntax (`notes.note:`, `custom_fields.value:`); automatischer Index-Rebuild beim Erststart ([changelog], [migration-v3]).            |
| **OCR & PDF-Toolchain**   | `ocrmypdf` (v17.12+ ab v3.2.1), `tesseract-ocr`, `ghostscript`, `qpdf`, `poppler-utils` (`pdftotext`), `unpaper`, `zxing-cpp` ([changelog], [migration-v3], [dockerfile]) | Ab v3 saubere Trennung zwischen OCR-Modus (`PAPERLESS_OCR_MODE`) und Archivdatei-Erzeugung (`PAPERLESS_ARCHIVE_FILE_GENERATION`) ([migration-v3]). |
| **Optionale Konverter**   | Apache Tika (`3.3.1.0`) + Gotenberg (`8.38`) ([compose-pg-tika])                                                                                                          | Nur für Office- und `.eml`-Konvertierung nötig; für reine Typst-PDF-Pipelines in Dev/CI verzichtbar ([compose-pg-tika], [paperpeace]).             |
| **CPU-Voraussetzung**     | `x86-64-v2` (SSE3, SSSE3, SSE4.1, SSE4.2, POPCNT, CMPXCHG16B) durch NumPy 2.4.0 ([migration-v3])                                                                          | Ältere CPUs oder eingeschränkte QEMU-VM-Profile stürzen im Classifier/Worker mit `SIGILL` ab ([migration-v3]).                                     |

Mit Version 3.x hat das Projekt mehrere historische Altlasten bereinigt, die für automatisierte Deployments unmittelbar relevant sind. Sowohl `PAPERLESS_SECRET_KEY` als auch `PAPERLESS_DBENGINE` sind nun verpflichtend, die bisherige Dokument- und Thumbnail-Verschlüsselung wurde vollständig entfernt, und eingehende Duplikate werden beim Konsumieren standardmäßig nicht mehr abgewiesen, sondern importiert und markiert (`PAPERLESS_CONSUMER_DELETE_DUPLICATES` ist standardmäßig deaktiviert) ([migration-v3]). Gleichzeitig führte v3.0 ein Python-Entry-Point-Plugin-System für Dokument- und Datums-Parser (`paperless_ngx.parsers`, `paperless_ngx.date_parsers`) sowie native Dateiversionierung ein ([changelog], [dev-docs], [erechnung-plugin]).

---

## 2. REST-API-Endpunkte und Versionierung

Die REST-API von Paperless-ngx ist strikt versioniert und generiert eine Live-OpenAPI-3-Spezifikation über `drf-spectacular` ([api-docs], [disc-10824], [knuckles-mcp]). Über `GET /api/schema/` (mit `?format=json` direkt als JSON) lässt sich das Schema programmatisch abrufen, während `/api/schema/view/` eine interaktive Swagger-UI bereitstellt ([api-docs], [disc-10824]). Externe Praxisberichte aus automatisierten Schemathesis-Benchmarks und Go-Client-Generierungen zeigen jedoch vereinzelten Drift zwischen dem generierten OpenAPI-Schema und dem Laufzeitverhalten (etwa undokumentierte Statuscodes oder Nullable-Sonderfälle), weshalb ein schlanker, manuell typisierter TypeScript-Adapter mit echten Container-Integrationstests einem blind generierten Client vorzuziehen ist ([schemathesis], [disc-11271]).

### API-Versionierung und Kompatibilitätsprüfung

Clients fordern eine feste API-Version über den HTTP-Header `Accept: application/json; version=10` an ([api-docs]). Aktuell werden die Versionen **9** und **10** unterstützt (Standard ohne Versionsangabe ist `10`); ungültige Versionsnummern weist der Server mit `406 Not Acceptable` zurück ([api-docs]). Jede authentifizierte Antwort liefert die Header `X-Api-Version: 10` und `X-Version: <Paperless-Version>`, über die unser Adapter beim Verbindungsaufbau seine Kompatibilität prüft ([api-docs]). Ältere API-Versionen bleiben laut Deprecation-Policy mindestens ein Jahr nach Veröffentlichung einer neuen API-Version unterstützt ([api-docs]).

Für `packages/adapter-paperless` ist die **Fixierung auf API v10** zwingend, weil sich zwischen v7 und v10 wesentliche Datenverträge verschoben haben: Ab v7 liefern `select`-Custom-Fields ihre Optionen als Objekt-Arrays `{id, label}` und erwarten beim Schreiben die Option-`id` statt eines Positionsindex; ab v8 enthalten Notizen ein vereinfachtes User-Objekt statt einer reinen ID; ab v9 ist `Document.created` ein reines Datum (`YYYY-MM-DD`) statt eines Zeitstempels (`created_date` ist veraltet) ([api-docs]). API v10 gestaltete zudem das Task-Tracking neu (`/api/tasks/` ist paginiert, nutzt `task_type` statt `task_name` sowie `trigger_source` statt `type`), lagerte PDF-Bearbeitungen (`merge`, `rotate`, `edit_pdf`) aus `/api/documents/bulk_edit/` in eigene Endpunkte aus und ersetzte `title_content` durch `text` und `title_search` ([api-docs]).

### Relevante Endpunkte für den Adapter-Lebenszyklus

| Bereich                         | Methode & Pfad                                                                                                                                                                                           | Parameter / Payload                                                                                                                                                                                                              | Antwort & Verhalten                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Health / Schema**             | `GET /api/`<br>`GET /api/schema/?format=json`                                                                                                                                                            | Unauthentifiziert (Alive-Check) bzw. authentifiziert ([disc-10824], [vigilmon])                                                                                                                                                  | `/api/` liefert ohne Auth `401` mit `{"detail": "Authentication credentials were not provided."}` ([vigilmon]); `/api/schema/` liefert OpenAPI-3-JSON ([disc-10824]).                                                                            |
| **Token-Auth**                  | `POST /api/token/`                                                                                                                                                                                       | JSON/Form: `username`, `password` ([api-docs])                                                                                                                                                                                   | Liefert Token für `Authorization: Token <token>` ([api-docs]).                                                                                                                                                                                   |
| **Headless OIDC**               | `/api/auth/headless/` (Client-Route z. B. `POST /api/auth/headless/app/v1/auth/provider/token`)                                                                                                          | `allauth.headless` Provider-Token-Payload ([disc-13855], [paperless-mcp])                                                                                                                                                        | Tauscht IdP-Token in ein Headless-Session-Token (`X-Session-Token`) ([paperless-mcp], [allauth-headless]).                                                                                                                                       |
| **Dokument-Upload**             | `POST /api/documents/post_document/`                                                                                                                                                                     | `multipart/form-data`: `document` (Pflicht), `title`, `created`, `correspondent`, `document_type`, `storage_path`, `tags` (mehrfach), `archive_serial_number`, `custom_fields` (ID-Array oder `{id: value}`-Objekt) ([api-docs]) | **Asynchron!** Liefert sofort `200 OK` mit der UUID des Consumption-Tasks ([api-docs]).                                                                                                                                                          |
| **Task-Tracking (v10)**         | `GET /api/tasks/?task_id={uuid}`<br>`GET /api/tasks/summary/`<br>`GET /api/tasks/status_counts/`<br>`GET /api/tasks/active/`<br>`POST /api/tasks/run/`<br>`POST /api/tasks/acknowledge/`                 | Query `task_id` bzw. Pagination; `run/` nur für privilegierte Benutzer ([api-docs], [dadl-ref])                                                                                                                                  | Paginierte Task-Liste mit `status` (`PENDING`, `STARTED`, `SUCCESS`, `FAILURE`, `REVOKED`), `task_type`, `trigger_source`, `related_document` (Doc-ID), `duplicate_documents` ([api-docs], [models-py], [serialisers-py], [serialisers-mirror]). |
| **Dokumente CRUD**              | `GET /api/documents/`<br>`GET /api/documents/{id}/`<br>`PATCH /api/documents/{id}/`<br>`DELETE /api/documents/{id}/`                                                                                     | `?full_perms=true`, `?version={version_id}`, Suche (`query`, `text`, `title_search`, `more_like_id`), `custom_field_query` ([api-docs])                                                                                          | `DELETE` verschiebt inkl. aller Versionen in den Papierkorb (`204 No Content`); `PATCH` aktualisiert Metadaten am Root-Dokument bzw. `content` an der gewählten Version ([api-docs], [dadl-ref]).                                                |
| **Dateizugriff & Metadaten**    | `GET /api/documents/{id}/download/`<br>`GET /api/documents/{id}/preview/`<br>`GET /api/documents/{id}/thumb/`<br>`GET /api/documents/{id}/metadata/`                                                     | `?original=true` (Standard `false` liefert Archiv-PDF!), `?version={version_id}` ([api-docs], [disc-3063], [views-py], [barryw-mcp])                                                                                             | `FileResponse` mit RFC-5987-`Content-Disposition`; `metadata/` liefert `original_checksum`, `archive_checksum`, `has_archive_version`, `barcodes`, `lang` ([views-py], [adv-usage]).                                                             |
| **Versionen (v3)**              | `POST /api/documents/{id}/update_version/`<br>`POST /api/documents/merge_as_versions/`<br>`PATCH /api/documents/{id}/versions/{version_id}/`<br>`DELETE /api/documents/{root_id}/versions/{version_id}/` | `update_version`: `multipart/form-data` (`document`, optional `version_label`); `merge_as_versions`: JSON (`documents`, `root_document_id`, `version_label`) ([api-docs])                                                        | Dateiversionen hängen unter dem Root-Dokument; `DELETE` löscht Nicht-Root-Version permanent (Root-Version liefert `400`) ([api-docs], [skills-ref]).                                                                                             |
| **Suche & Autocomplete**        | `GET /api/documents/?query=...`<br>`GET /api/search/autocomplete/?term=...&limit=10`                                                                                                                     | Tantivy-Volltextsyntax (`notes.note:`, `custom_fields.value:`, `custom_fields.name:`) ([api-docs], [migration-v3])                                                                                                               | Suchtreffer enthalten `__search_hit__: {score, highlights, rank}` ([api-docs]).                                                                                                                                                                  |
| **Bulk-Operationen**            | `POST /api/documents/bulk_edit/`<br>`POST /api/bulk_edit_objects/`                                                                                                                                       | `bulk_edit`: `{documents, method, parameters}` (u. a. `modify_custom_fields`, `set_permissions`, `modify_tags`, `reprocess`, `delete`); `bulk_edit_objects`: `all`, `filters` (v10) ([api-docs])                                 | **Asynchron!** Liefert `{"result": "OK", "task_id": "..."}` zum Polling unter `/api/tasks/` ([api-docs]).                                                                                                                                        |
| **Custom Fields & Taxonomien**  | `/api/custom_fields/`<br>`/api/correspondents/`<br>`/api/document_types/`<br>`/api/tags/`<br>`/api/storage_paths/`                                                                                       | Standard-DRF-ViewSets (`GET`, `POST`, `PATCH`, `DELETE`), Filter z. B. `name__iexact`, `name__icontains`, `id__in` ([dadl-ref])                                                                                                  | `tags` unterstützt Hierarchien (`parent`, max. Tiefe 5) ([usage-docs], [dadl-ref]); `delete_custom_field` löscht auch alle Werte auf allen Dokumenten ([dadl-ref], [skills-ref]).                                                                |
| **Notizen, Share Links, Trash** | `/api/documents/{id}/notes/`<br>`/api/share_links/`<br>`GET` / `POST /api/trash/`                                                                                                                        | ShareLink: `{document, expiration, file_version: "original"                                                                                                                                                                      | "archive"}`([disc-8345], [sharelink-gist]); Trash`POST`: `{documents, action: "restore"                                                                                                                                                          | "empty"}` ([paperless-go-39]) | Notizen werden ab v3.5.0 als Markdown gerendert ([changelog]); bei `POST notes/` direkt nach `PATCH document/` ist eine Race Condition dokumentiert (#12749, Zurücksetzen von `created`) ([issue-12749]). |
| **Workflows & Benutzerkontext** | `/api/workflows/`, `/api/workflow_triggers/`, `/api/workflow_actions/`<br>`/api/users/`, `/api/groups/`, `/api/ui_settings/`, `/api/profile/`                                                            | `ui_settings/` liefert User-ID, Username, Superuser-Flag und effektive Berechtigungen ([dadl-ref])                                                                                                                               | Webhook-Header und Passwörter werden beim Lesen maskiert zurückgegeben und müssen bei `PATCH` erneut vollständig gesendet werden ([dadl-ref]).                                                                                                   |

### Asynchroner Upload, Versionierungs-Pipeline und Nebenläufigkeit

Da `POST /api/documents/post_document/` die Datei lediglich entgegennimmt und an Celery übergibt, liefert der Aufruf sofort HTTP `200` mit der UUID des Consumption-Tasks statt einer fertigen Dokument-ID ([api-docs]). Der Adapter fragt anschließend periodisch `GET /api/tasks/?task_id={uuid}` ab, bis `status` einen der Endzustände (`SUCCESS`, `FAILURE`, `REVOKED`) erreicht ([api-docs], [models-py]). Erst bei `SUCCESS` enthält das Task-Objekt die erzeugte Dokument-ID im Feld `related_document` ([serialisers-py], [serialisers-mirror]). Auch `POST /api/documents/{id}/update_version/` durchläuft im Backend die Consumer-Pipeline (`_create_version_from_root` in `src/documents/consumer.py`) ([consumer-py]); da die exakte HTTP-Antwortstruktur von `update_version` in den ausgewerteten Dokumentationsauszügen nicht vollständig spezifiziert ist und in Schemathesis-Checks als abweichend markiert wurde ([schemathesis]), muss `packages/adapter-paperless` das konkrete Antwortformat gegen das Live-`/api/schema/` der gepinnten Container-Version im CI verifizieren.

```http
POST /api/documents/post_document/ HTTP/1.1
Host: paperless.internal:8000
Authorization: Token <api_token>
Accept: application/json; version=10
Content-Type: multipart/form-data; boundary=----TypstBoundary

------TypstBoundary
Content-Disposition: form-data; name="document"; filename="angebot-2026-042.pdf"
Content-Type: application/pdf

<PDF/A-3b Binärdaten mit payload.json, schema.json, manifest.json>
------TypstBoundary
Content-Disposition: form-data; name="title"

Angebot 2026-042
------TypstBoundary
Content-Disposition: form-data; name="created"

2026-12-10
------TypstBoundary
Content-Disposition: form-data; name="document_type"

4
------TypstBoundary
Content-Disposition: form-data; name="custom_fields"

{"1": "ANG-2026-042", "2": "EUR1490.00"}
------TypstBoundary--
```

Ein kritisches Laufzeitdetail betrifft konkurrierende Schreibvorgänge auf demselben Dokument: Bei unmittelbar aufeinanderfolgendem `PATCH /api/documents/{id}/` und `POST /api/documents/{id}/notes/` wurde in Issue #12749 beobachtet, dass die Notizerstellung ein zuvor geändertes `created`-Datum zurücksetzt ([issue-12749]). Zudem können schnell aufeinanderfolgende Bulk-Edits in Verbindung mit Papierkorb-Wiederherstellungen zu Dateisperren auf `media/media.lock` führen ([consumer-py], [disc-14652]). Der Adapter sollte Mutationen pro Dokument daher strikt serialisieren und eventuelle Notizen erst nach abgeschlossenem Metadaten-Update anlegen.

---

## 3. Datenstrukturen und Custom Fields im Detail

### Kernmodell `Document` und Versionierungs-Semantik

Im Django-Datenmodell (`src/documents/models.py`) erbt `Document` von `SoftDeleteModel` und `ModelWithOwner` ([models-py]). Charakteristisch für Paperless-ngx v3 ist die **selbstreferenzielle Dateiversionierung**: Statt einer separaten Tabelle verweist jede Folgeversion über `root_document` (ForeignKey auf `self`) auf das Wurzel-Dokument, ergänzt um ein eindeutiges `version_index`-Feld pro Root-Dokument und ein optionales `version_label` (max. 64 Zeichen) ([models-py]). Dabei gelten **Root-Metadaten** (`title`, `tags`, `correspondent`, `document_type`, `storage_path`, `custom_fields`, `permissions`) stets gemeinsam für alle Versionen, während **Dateidaten** (`filename`, `archive_filename`, `mime_type`, `checksum`, `archive_checksum`, `page_count`, extrahierter `content`) pro einzelner Dateiversion verwaltet werden ([api-docs], [consumer-py]). Im Gegensatz zu Alfresco, wo `GET /nodes/{nodeId}/versions/{versionId}` historische Metadaten-Schnappschüsse mitführt, überschreibt jede Metadatenänderung in Paperless-ngx immer den aktuellen Stand des gesamten Versionsbaums ([api-docs], [alfresco-versions]).

Die Kernfelder des `Document`-Modells unterliegen klaren technischen Beschränkungen, die das Mapping berücksichtigen muss. Das Titelfeld `title` ist auf 128 Zeichen begrenzt (`CharField(max_length=128)`), und `created` speichert ab API v9/v10 ausschließlich ein reines Datum (`DateField`, `YYYY-MM-DD`) ohne Uhrzeit oder Zeitzone — Zeitstempel existieren nur für die schreibgeschützten Systemfelder `added` und `modified` ([api-docs], [models-py]). Die Taxonomien `correspondent`, `document_type` und `storage_path` sind als einfache 1:1-Foreign-Keys modelliert, sodass ein Dokument stets maximal einen Korrespondenten (mehrere Korrespondenten sind lediglich ein offener Feature-Request), einen Dokumenttyp und einen Speicherpfad tragen kann ([models-py], [disc-index]). Demgegenüber bilden `tags` seit v2.19 eine M:N-Baumhierarchie mit maximal 5 Ebenen, bei der das Setzen eines Kind-Tags automatisch sämtliche Eltern-Tags zuweist und das Entfernen eines Eltern-Tags rekursiv alle Kind-Tags löscht ([models-py], [usage-docs]). Die optionale `archive_serial_number` (ASN) ist eine global eindeutige vorzeichenlose 32-Bit-Ganzzahl (`0` bis `4.294.967.295`), die beim Zusammenführen von Dokumenten als Versionen auf dem Root-Dokument konsolidiert wird ([models-py], [usage-docs]). Zur Duplikaterkennung vergleicht der Consumer die Datei-Checksumme gegen `checksum` und `archive_checksum` bestehender (auch gelöschter) Dokumente; seit v3 werden Duplikate standardmäßig zugelassen und über `duplicate_documents` ausgewiesen ([consumer-py], [migration-v3], [serialisers-py]).

### Spezifikation aller 10 Custom-Field-Datentypen

`CustomField` definiert global eindeutige Feldnamen (`UniqueConstraint` auf `name`) und einen nach Erstellung **unveränderlichen** `data_type` ([models-py], [usage-docs]). Jedes Custom Field kann einem Dokument über `CustomFieldInstance` maximal einmal zugewiesen werden ([models-py], [usage-docs]). Alle 10 im Quellcode (`src/documents/models.py` und `serialisers.py`) implementierten Datentypen sind in der folgenden Übersicht zusammengefasst ([models-py], [dadl-ref], [serialisers-py]).

| `data_type`    | DB-Spalte (`CustomFieldInstance`)                                                | Format, Constraints & `extra_data`                                                                                                                                                                                                            | Unterstützte `custom_field_query`-Operatoren                                                                                                 |
| -------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `string`       | `value_text` (`CharField`)                                                       | Max. **128 Zeichen** (`MaxLengthValidator(128)`) ([models-py], [serialisers-py]).                                                                                                                                                             | `exact`, `in`, `isnull`, `exists`, `icontains`, `istartswith`, `iendswith` ([api-docs]).                                                     |
| `longtext`     | `value_long_text` (`TextField`)                                                  | Kein 128-Zeichen-Limit (unbegrenztes Textfeld) ([models-py], [issue-13456]).                                                                                                                                                                  | Basisoperatoren (`exact`, `in`, `isnull`, `exists`) sowie Tantivy `custom_fields.value:` ([api-docs], [migration-v3]).                       |
| `url`          | `value_url` (`URLField`)                                                         | Gültige URL-Syntax nach Django-Validator ([models-py]).                                                                                                                                                                                       | `exact`, `in`, `isnull`, `exists`, `icontains`, `istartswith`, `iendswith` ([api-docs]).                                                     |
| `date`         | `value_date` (`DateField`)                                                       | ISO-Datum `YYYY-MM-DD` (keine Uhrzeit) ([models-py], [dadl-ref]).                                                                                                                                                                             | `exact`, `in`, `isnull`, `exists`, `gt`, `gte`, `lt`, `lte`, `range` (inkl. relativer Ausdrücke wie `"today"`, `"in 30 days"`) ([api-docs]). |
| `boolean`      | `value_bool` (`BooleanField`)                                                    | `true` / `false` (nullable) ([models-py], [usage-docs]).                                                                                                                                                                                      | `exact`, `in`, `isnull`, `exists` ([api-docs]).                                                                                              |
| `integer`      | `value_int` (`IntegerField`)                                                     | Ganzzahl; ab v3.0.0 auf den PostgreSQL-Integer-Wertebereich validiert ([changelog], [models-py]).                                                                                                                                             | `exact`, `in`, `isnull`, `exists`, `gt`, `gte`, `lt`, `lte`, `range` ([api-docs]).                                                           |
| `float`        | `value_float` (`FloatField`)                                                     | Gleitkommazahl ([models-py]).                                                                                                                                                                                                                 | `exact`, `in`, `isnull`, `exists`, `gt`, `gte`, `lt`, `lte`, `range` ([api-docs]).                                                           |
| `monetary`     | `value_monetary` (`CharField(128)`) + `value_monetary_amount` (`GeneratedField`) | String mit optionalem 3-stelligem ISO-Währungscode + exakt 2 Nachkommastellen (z. B. `EUR12.34`, `GBP123.45`); `extra_data: {"default_currency": "EUR"}` (genau 3 Zeichen) ([models-py], [dadl-ref], [serialisers-py], [serialisers-mirror]). | `exact` (ab v3.0.0 exakt suchbar [changelog]), `in`, `isnull`, `exists`, `icontains`, `istartswith`, `iendswith` ([api-docs]).               |
| `documentlink` | `value_document_ids`                                                             | Array ganzzahliger Dokument-IDs (`number[]`) oder `null`; spiegelt Verknüpfungen bidirektional über `reflect_doclinks` ([models-py], [serialisers-py], [serialisers-mirror]).                                                                 | `exact`, `in`, `isnull`, `exists`, `contains` (Superset-Prüfung, z. B. `[3, 7]`) ([api-docs]).                                               |
| `select`       | `value_select`                                                                   | `extra_data: {"select_options": [{"id": "...", "label": "..."}]}`; am Dokument wird zwingend die auto-generierte **`id`**, nicht das `label` gespeichert ([api-docs], [dadl-ref], [serialisers-py]).                                          | `exact`, `in`, `isnull`, `exists` ([api-docs]).                                                                                              |

### Typ-Mapping (`schema.json` draft-07 -> Paperless-ngx v3) und kritische Schreib-Semantik

Die Abbildung zwischen DMS-neutralen JSON-Schema-Typen (draft-07 in unserer `schema.json`) und Paperless-ngx erfordert vier deterministische Adapter-Transformationen und zeigt zwei echte Strukturlücken:

| JSON Schema (draft-07)              | Mapping-Status | Paperless-ngx v3 Zieltyp                      | Constraint / Limit                                                      | Adapter-Regel                                                                                                                 |
| ----------------------------------- | -------------- | --------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `string` (`maxLength <= 128`)       | 1:1 Direkt     | `CustomField.string` / `Document.title`       | max. 128 Zeichen ([models-py], [serialisers-py])                        | Direkte Übernahme in `value_text` bzw. `Document.title`; überlange Strings werfen HTTP 400.                                   |
| `string` (`> 128` / Markdown)       | Transformation | `CustomField.longtext`                        | `TextField`, kein 128-Limit ([models-py], [issue-13456])                | Adapter routet Felder mit `maxLength > 128` oder Mehrzeiligkeit auf `value_long_text`.                                        |
| `string` (`format: uri`)            | 1:1 Direkt     | `CustomField.url`                             | Django `URLField` ([models-py])                                         | Direktes 1:1-Mapping auf `value_url` (validiert vollständiges URL-Schema).                                                    |
| `string` (`format: date`)           | 1:1 Direkt     | `Document.created` / `CustomField.date`       | nur `YYYY-MM-DD` ([api-docs], [models-py])                              | Direktes 1:1-Mapping als `DateField`; `Document.created` ist ab API v9/v10 reines Datum.                                      |
| `string` (`format: date-time`)      | Transformation | `CustomField.date`                            | Kürzt Zeit/TZ -> `YYYY-MM-DD` ([models-py])                             | Kein `DateTimeField` vorhanden; Adapter schneidet Uhrzeit/TZ ab (Exaktwert verbleibt in `payload.json`).                      |
| `boolean` / `integer` / `number`    | 1:1 Direkt     | `CustomField.boolean` / `integer` / `float`   | PG 32-Bit-Int-Bereich ab v3 ([changelog], [models-py])                  | Direkte 1:1-Zuordnung auf `value_bool`, `value_int` und `value_float`.                                                        |
| `object {amount, currency}`         | Transformation | `CustomField.monetary`                        | `EUR123.45` (exakt 2 Dezimalstellen) ([dadl-ref], [serialisers-mirror]) | Serialisiert 3-stelligen ISO-Währungscode + 2 Nachkommastellen; `extra_data.default_currency` konfigurieren.                  |
| `string` (`enum`)                   | Transformation | `CustomField.select`                          | Label -> `option.id` auflösen ([api-docs], [dadl-ref])                  | Löst Enum-Label über `extra_data.select_options` auf die auto-generierte `option.id` auf (API v7+).                           |
| `array<string \| number>`           | Strukturlücke  | `Document.tags` / `documentlink` / `longtext` | Keine Multi-Value-Custom-Fields ([usage-docs])                          | Ein `CustomField` ist pro Dokument nur einmal zulässig; Ausweichen auf `tags`, `documentlink` oder serialisierten `longtext`. |
| `nested object` / Positionstabellen | Strukturlücke  | JSON-Pointer (flach) / nur PDF/A-3b           | Keine Verschachtelung im DMS (`APP.md`)                                 | Kernpfade per JSON-Pointer abflachen; vollständige Struktur bleibt verlustfrei in `payload.json` (PDF/A-3b).                  |

Über das reine Typ-Mapping hinaus erfordert die **Aktualisierungs-Semantik bei `PATCH`** besondere Disziplin. Zwar aktualisiert `PATCH /api/documents/{id}/` skalare Top-Level-Felder partiell, doch zeigen Drittanbieter-API-Dokumentationen und Praxis-Bugreports (etwa `paperless-gpt#1031` auf Paperless-ngx v3.0.4), dass das Mitsenden der Listenfelder `tags` oder `custom_fields` als vollständiger Listen-Ersatz wirkt und ausgelassene Custom Fields am Dokument entfernt werden ([skills-ref], [paperless-gpt-1031]). Im `DocumentSerializer` (`src/documents/serialisers.py`) ist zudem explizit implementiert, dass im `PATCH`-Body fehlende `DOCUMENTLINK`-Felder aktiv über `bulk_edit.remove_doclink` aufgelöst werden ([serialisers-mirror]), während das Senden von `"custom_fields": null` historisch zu HTTP-500-Fehlern führte (`paperless-ngx#5062`) ([issue-5062]). Eine analoge Replace-Semantik dokumentieren Drittanbieter-Referenzen (`dadl.ai`) für `PATCH /api/custom_fields/{id}/` bei `select`-Feldern: Hier muss stets die vollständige `select_options`-Liste inklusive bestehender `id`-Werte gesendet werden, da ausgelassene Optionen gelöscht werden und betroffene Dokumente ihre Zuordnung verlieren ([dadl-ref]). Für gezielte Einzel-Updates an Custom Fields sollte der Adapter daher bevorzugt den asynchronen Bulk-Endpunkt `POST /api/documents/bulk_edit/` mit `method: "modify_custom_fields"` (`add_custom_fields` / `remove_custom_fields`) nutzen oder vor einem `PATCH` zwingend ein `GET` mit vollständigem Merge ausführen ([api-docs], [paperless-gpt-1031]).

---

## 4. Authentifizierung und Berechtigungsmodell

### Die fünf Authentifizierungsmechanismen und die OIDC-Lücke

Die REST-API von Paperless-ngx unterstützt fünf Authentifizierungsverfahren, die sich stark in ihrer Eignung für benutzerkontextuelle SSO-Integrationen unterscheiden ([api-docs]).

| Verfahren                            | Header / Mechanismus                                                                                                                                                                | Konfiguration                                                                                                                                                 | Bewertung für `packages/adapter-paperless`                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Token Authentication**             | `Authorization: Token <key>` (Erhalt via `POST /api/token/`, UI „My Profile“ oder Django Admin/CLI) ([api-docs], [disc-8515])                                                       | Standardmäßig aktiv; Rate-Limit über `PAPERLESS_TOKEN_THROTTLE_RATE` ([config-docs], [pyproject])                                                             | **Ideal für Dev & CI.** Ein Token pro Benutzer (Neuerstellung widerruft das alte Token); keine OAuth-Scopes — trägt volle Rechte des Benutzers ([dadl-ref], [gladys-doc]).                                                   |
| **Basic Authentication**             | `Authorization: Basic <base64(user:pass)>` ([api-docs])                                                                                                                             | Standardmäßig aktiv                                                                                                                                           | Nur für lokale Tests/Bootstrap über HTTPS; keine Produktions- oder SSO-Option.                                                                                                                                               |
| **Session Authentication**           | Django Session-Cookie + CSRF-Token ([api-docs])                                                                                                                                     | `PAPERLESS_CSRF_TRUSTED_ORIGINS`, `PAPERLESS_SESSION_COOKIE_AGE` ([config-docs], [config-md])                                                                 | Nur für Browser-Zugriffe innerhalb derselben Origin; ungeeignet für Backend-Adapter.                                                                                                                                         |
| **Remote User Auth (API)**           | Vertrauenswürdiger Proxy-Header (Standard `HTTP_REMOTE_USER`, anpassbar) ([config-docs], [csdn-remote])                                                                             | `PAPERLESS_ENABLE_HTTP_REMOTE_USER=true`, `PAPERLESS_ENABLE_HTTP_REMOTE_USER_API=true`, `PAPERLESS_HTTP_REMOTE_USER_HEADER_NAME` ([config-docs], [disc-5558]) | Ermöglicht Benutzerkontext-Delegation hinter einem strikt abgeschotteten Reverse Proxy (z. B. Caddy/Traefik + Authelia/oauth2-proxy) ([disc-5558], [disc-4553]). Hohes Sicherheitsrisiko ohne Netzisolation ([config-docs]). |
| **Headless OIDC (`django-allauth`)** | Mount unter `/api/auth/headless/` (Token-Tausch z. B. via `/api/auth/headless/app/v1/auth/provider/token` -> `X-Session-Token`) ([disc-13855], [paperless-mcp], [allauth-headless]) | `PAPERLESS_SOCIALACCOUNT_PROVIDERS`, `PAPERLESS_SOCIAL_ACCOUNT_SYNC_GROUPS` (ab v3 ggf. `token_auth_method` explizit setzen) ([migration-v3], [config-docs])  | Einziger nativer OIDC-API-Pfad ohne Proxy-Header-Trick; erfordert jedoch einen zusätzlichen Session-Token-Exchange ([paperless-mcp], [allauth-headless]).                                                                    |

Im direkten Vergleich zu Alfresco Community (das ab ACS 23.2 über das `identity-service`-Subsystem standardmäßige OIDC-JWTs direkt per `Authorization: Bearer <access_token>` an REST- und CMIS-Endpunkten akzeptiert [alfresco-oidc], [alfresco-bearer]) offenbart Paperless-ngx eine wesentliche Lücke: **Paperless-ngx akzeptiert keine nativen OIDC-Bearer-Tokens (`Authorization: Bearer <jwt>`) direkt an den `/api/*`-Endpunkten** (offener Feature-Request in Discussion #8354) ([disc-8354]). Benutzer, die sich ausschließlich per OIDC/Keycloak anmelden, können zudem in der Web-UI ohne gesetztes lokales Passwort kein API-Token anlegen; dies erfordert einen administrativen Eingriff über Django-Admin oder die CLI ([disc-8354]). Zwar ist `allauth.headless.urls` im Backend unter `/api/auth/headless/` eingebunden ([disc-13855]), doch die konkrete App-Client-Route `/api/auth/headless/app/v1/auth/provider/token` entstammt Drittanbieter-Integrationen wie `paperless-mcp` ([paperless-mcp]) und sollte bei produktiver OIDC-Nutzung im CI gezielt getestet werden. Zusätzlich wurde in Issue #13656 (auf v3.0.5) ein Fall gemeldet, bei dem parallele OIDC-Logins mit aktiviertem `PAPERLESS_SOCIAL_ACCOUNT_SYNC_GROUPS` temporär Gruppenmitgliedschaften verloren, während API-Tokens stabil blieben; auch wenn Maintainer den Fehler bislang nicht reproduzieren konnten und eine Ursache in `allauth` oder dem mobilen Client vermuteten, unterstreicht der Fall die Robustheit von API-Tokens im CI-Betrieb ([issue-13656]). Hinter Reverse Proxies verlangt Paperless v3 außerdem `PAPERLESS_TRUSTED_PROXIES`, `PAPERLESS_ALLAUTH_TRUSTED_PROXY_COUNT` und `PAPERLESS_ALLAUTH_TRUSTED_CLIENT_IP_HEADER`, um `403 Forbidden`-Fehler durch Allauth-Rate-Limiting auszuschließen ([migration-v3]).

### Berechtigungsmodell: Global vs. Object-Level, CORS & CSRF

Paperless-ngx trennt strikt zwischen **globalen Django-Modellberechtigungen** (z. B. `view_document`, `add_document`, `change_document`, `delete_document`, `view_customfield`, `add_tag`, `AppConfig`) und **Objekt-Berechtigungen** auf einzelnen Dokumenten, Tags, Korrespondenten, Dokumenttypen und Speicherpfaden ([skills-ref], [usage-docs]). Neu angelegte Benutzer erhalten standardmäßig keinerlei Rechte und erben diese über ihre Django-Gruppen ([usage-docs]). Auf Objektebene regelt Paperless den Zugriff über das Feld `owner` (Benutzer-ID oder `null`) sowie eine explizite Berechtigungsmatrix ([api-docs]):

```json
{
  "owner": 2,
  "set_permissions": {
    "view": { "users": [3], "groups": [1] },
    "change": { "users": [], "groups": [2] }
  }
}
```

Für API-Clients gelten dabei vier wesentliche Regeln:

1. **Verkürzte vs. vollständige Berechtigungsausgabe:** Standardantworten auf `/api/documents/{id}/` liefern lediglich das boolesche Flag `user_can_change`. Erst der Query-Parameter `?full_perms=true` gibt die vollständige `permissions`-Struktur mit `view`/`change`-Benutzer- und Gruppenlisten zurück ([api-docs]).
2. **Eigentümer- und Superuser-Pflicht bei Rechteänderungen:** Nur der aktuelle Objekt-Eigentümer (`owner`) oder ein Superuser darf `owner` oder `set_permissions` überschreiben ([api-docs], [skills-ref]). Bei Dateiversionen erbt jede neue Version automatisch den Eigentümer des Root-Dokuments (`owner_id=root_doc_frozen.owner_id`) ([consumer-py]).
3. **Automatische Rechtevergabe per Workflow:** Da Paperless-ngx keine Ordner-ACL-Vererbung kennt, lassen sich Eigentümer sowie View-/Change-Berechtigungen beim Import über Workflow-Aktionen (`ASSIGNMENT` / `REMOVAL`) automatisiert setzen oder entziehen ([usage-docs], [consumer-py]). Workflows selbst besitzen allerdings keine eigenen Objektberechtigungen — jeder Benutzer mit globalem Workflow-Bearbeitungsrecht sieht sämtliche Workflows ([usage-docs]).
4. **CORS und CSRF:** `PAPERLESS_URL` (z. B. `https://paperless.domain.com`, ohne abschließenden Slash und ohne Subpfad) konfiguriert kombiniert `ALLOWED_HOSTS`, `CORS_ALLOWED_HOSTS` und `CSRF_TRUSTED_ORIGINS` ([config-docs], [config-md]). Für zusätzliche Frontend-Origins (z. B. unsere Vite-/React-App im Browser) müssen `PAPERLESS_CORS_ALLOWED_HOSTS` (Standard `http://localhost:8000`) und bei Session-Zugriffen `PAPERLESS_CSRF_TRUSTED_ORIGINS` explizit ergänzt werden ([config-md]).

---

## 5. PDF/A-3b-Verhalten bei Upload, OCR und Archivierung

### Entkopplung von OCR und Archiverzeugung ab v3

Eine der wichtigsten Neuerungen in Paperless-ngx v3 ist die Entkopplung von Texterkennung (OCR) und PDF/A-Archivdatei-Generierung ([migration-v3]). Während v2 beide Aspekte über `PAPERLESS_OCR_MODE=skip|skip_noarchive` und `PAPERLESS_OCR_SKIP_ARCHIVE_FILE` vermischte, steuern ab v3 zwei unabhängige Parameter das Verhalten ([migration-v3], [ocrskill]):

| Variable                            | Gültige Werte                                                    | Bedeutung & Empfehlung für Typst-PDF/A-3b                                                                                                                                                                                                           |
| ----------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAPERLESS_OCR_MODE`                | `auto` (Default), `redo`, `force`, `off`                         | `auto` prüft Text per `pdftotext` und überspringt OCR bei Born-Digital-PDFs; `off` deaktiviert Tesseract vollständig (ideal für reine Typst-CI-Runs); `redo`/`force` überschreiben bzw. rastern bestehende Textebenen ([migration-v3], [ocrskill]). |
| `PAPERLESS_ARCHIVE_FILE_GENERATION` | `auto` (Default), `always`, `never`                              | `always` erzwingt stets eine OCRmyPDF-Archivkopie; `auto` überspringt die Archiverzeugung bei getaggten oder textreichen Born-Digital-PDFs; `never` verzichtet komplett auf Archivkopien ([migration-v3], [consumer-py]).                           |
| `PAPERLESS_OCR_OUTPUT_TYPE`         | `pdfa` (Default = PDF/A-2b), `pdfa-1`, `pdfa-2`, `pdfa-3`, `pdf` | Standard `pdfa` entspricht **ISO 19005-2 (PDF/A-2b)**, das beliebige eingebettete Dateien wie JSON/XML nicht vorsieht — erst **ISO 19005-3 (PDF/A-3)** erlaubt Embedded Files ([ocrskill], [pdfa-wiki]).                                            |

Der Quellcode in `src/documents/consumer.py` (`should_produce_archive`) legt exakt fest, wann eine Archivdatei entsteht ([consumer-py]):

1. Fordert der gewählte Parser eine PDF-Darstellung (`parser.requires_pdf_rendition == True`), wird **immer** ein Archiv erzeugt; kann der Parser kein Archiv erzeugen (`can_produce_archive == False`), wird **nie** eines erzeugt.
2. Bei `PAPERLESS_ARCHIVE_FILE_GENERATION=always` liefert die Funktion immer `True`, bei `never` immer `False`.
3. Bei `PAPERLESS_ARCHIVE_FILE_GENERATION=auto` wird für Bilder (`image/*`) stets ein Archiv erzeugt. Für `application/pdf` prüft Paperless zunächst `is_tagged_pdf(document_path)` (bei getaggtem PDF -> `False`) und extrahiert danach Text über `extract_pdf_text(document_path)`: Liegt die Textlänge über `PDF_TEXT_MIN_LENGTH`, gilt das Dokument als Born-Digital-PDF und erhält **keine** Archivkopie (`False`); liegt sie darunter (z. B. ein reines Deckblatt/Grafik-PDF mit wenig Text), gilt es als Scan und durchläuft die OCRmyPDF-Archivierung (`True`) ([consumer-py]).

### Schutz eingebetteter PDF/A-3b-Dateien (`payload.json`, `schema.json`, `manifest.json`)

```mermaid
flowchart TD
  Upload["Upload Typst PDF/A-3b<br/>(eingebettet: payload.json, schema.json, manifest.json)"] --> Consumer["Paperless-ngx Consumer<br/>(consumer.py)"]
  Consumer --> Orig["ORIGINALS_DIR<br/>Byte-identisches Original<br/>(niemals verändert)"]
  Consumer --> Check{"should_produce_archive()<br/>(ARCHIVE_FILE_GENERATION)"}

  Check -- "never / auto (Born-Digital mit Text)" --> NoArch["Keine Archivdatei<br/>(has_archive_version = false)"]
  Check -- "always / auto (wenig Text)" --> OCR["OCRmyPDF + Ghostscript<br/>(Default: PDF/A-2b / ISO 19005-2)"]
  OCR --> Arch["ARCHIVE_DIR<br/>Archivkopie<br/>(Embedded Files potenziell entfernt)"]

  NoArch --> DlDef["GET /download/ (Default: original=false)"]
  Arch --> DlDef
  DlDef -. "Liefert ARCHIVE_DIR, falls vorhanden!" .-> Risk["Risiko: extractEnvelope() scheitert"]

  Orig --> DlOrig["GET /download/?original=true"]
  DlOrig --> Safe["Garantiert byte-identisches PDF/A-3b<br/>-> pdf-lib extractEnvelope() OK"]
```

Aus der Pipeline-Analyse und Praxisberichten ergeben sich vier zwingende Schutzregeln für unseren PDF/A-3b-Round-Trip:

1. **Zwingendes `?original=true` beim Download:** Paperless-ngx verändert die Datei in `ORIGINALS_DIR` niemals ([consumer-py], [ocrskill]). Sobald jedoch eine Archivversion existiert (`has_archive_version=true`), liefern `GET /api/documents/{id}/download/` und `/preview/` standardmäßig (`original=false`) die **Archivdatei** aus ([barryw-mcp], [ocrskill]). Wie Praxisberichte zu XRechnung-/XML-Layern (Issue #4724) und dem ZUGFeRD-Plugin (`paperless-ngx-erechnung`) zeigen, gefährdet der OCRmyPDF-/Ghostscript-Durchlauf (Standard `PDF/A-2b`) eingebettete Dateien sowie PDF/A-3-Konformität ([issue-4724], [erechnung-plugin], [ocrskill], [pdfa-wiki]). `packages/adapter-paperless` **muss** daher für `extractEnvelope()` ausnahmslos `?original=true` (ggf. kombiniert mit `&version={versionId}`) anfordern ([api-docs], [views-py], [disc-3063], [barryw-mcp]).
2. **Share Links ebenfalls auf `"original"` festlegen:** Beim Erstellen von Share Links über `/api/share_links/` ist `"file_version": "original"` zu setzen — nicht nur zum Erhalt der eingebetteten JSON-Datenschicht, sondern auch weil `file_version: "archive"` fehlschlägt, sobald bei `PAPERLESS_ARCHIVE_FILE_GENERATION=never` keine Archivdatei existiert (Discussion #8345) ([disc-8345], [sharelink-gist]).
3. **Sichere Standardkonfiguration für Typst-Instanzen:** Für dedizierte CI-Instanzen empfiehlt sich `PAPERLESS_OCR_MODE=off` + `PAPERLESS_ARCHIVE_FILE_GENERATION=never`. In gemischten Umgebungen mit Scanner-Importen sollte mindestens `PAPERLESS_ARCHIVE_FILE_GENERATION=auto` (optional ergänzt um `PAPERLESS_OCR_OUTPUT_TYPE=pdfa-3`) genutzt und die Auslieferung per `?original=true` im CI gegen beide Modi (`never` und `always`) verifiziert werden ([migration-v3], [ocrskill]).
4. **Grenzen des Parser-Plugin-Frameworks (`paperless_ngx.parsers`):** Zwar zeigt `paperless-ngx-erechnung`, wie ein Python-Entry-Point-Parser (Score `100` gegenüber Default `10`) hybride ZUGFeRD-PDF/A-3-Dateien als Pass-Through-Archiv durchreichen und XML-Inhalte in den Volltextindex übernehmen kann ([erechnung-plugin]). Offizielle Dokumentation und Plugin-Maintainer bestätigen jedoch zwei harte Einschränkungen: Drittanbieter-Plugins werden von Paperless-ngx offiziell nicht supportet ([dev-docs]), und die Plugin-Schnittstelle erlaubt derzeit **weder das programmatische Anlegen von Custom Fields noch das Setzen von Tags oder Metadaten** an Dokumenten (Discussion #12799) ([erechnung-plugin], [disc-12799]). Ein eigenes Paperless-Parser-Plugin ist für unseren DMS-agnostischen Core daher nicht sinnvoll.

---

## 6. Integrationsarten, Workflows/Webhooks und UI-Grenzen

### Workflows und Outbound-Webhooks (Integration mit `pg-boss`)

Im Gegensatz zu Alfresco Community (ActiveMQ CloudEvents) bietet Paperless-ngx native **HTTP-Webhooks** innerhalb seiner Workflow-Engine, die sich direkt an einen Hono-Endpunkt und unsere `pg-boss`-Queue anbinden lassen (`APP.md`, [usage-docs], [webhooks-py]):

- **Trigger:** `Consumption Started`, `Document Added`, `Document Updated`, `Scheduled` (zeitgesteuert über `schedule_date_field` oder `schedule_date_custom_field`) sowie ab v3.5.0 **`Manual`** (on-demand aus der Dokumentenliste oder dem Dokumentenmenü im Hintergrund) ([usage-docs], [changelog], [models-py]).
- **Filter:** Tags (`Any`, `All`, `No`), Document Type (`is` / `not`), Correspondent (`is` / `not`), Storage Path (`is` / `not`) sowie beliebige `Custom field query`-Filter ([usage-docs]).
- **Aktionen (`WorkflowActionType`):** `ASSIGNMENT`, `REMOVAL`, `EMAIL`, `WEBHOOK`, `PASSWORD_REMOVAL` und `MOVE_TO_TRASH` (sequenziell nach `order`) ([usage-docs], [models-py]).
- **Template-Variablen (Jinja2):** In Body und Feldern stehen für alle Trigger `{{correspondent}}`, `{{document_type}}`, `{{owner_username}}`, `{{added*}}`, `{{original_filename}}`, `{{filename}}`, `{{custom_fields}}` (z. B. `{{ custom_fields | get_cf_value("Angebotsnummer", "") }}`) und `{{doc_title}}` bereit; für `added`/`updated` zusätzlich `{{doc_id}}`, `{{doc_url}}` (erfordert `PAPERLESS_URL`) und `{{created*}}` ([usage-docs]).

Die exakte Implementierung des Webhook-Versands in `src/documents/workflows/webhooks.py` offenbart vier betriebskritische Grenzen ([webhooks-py]):

| Parameter (`webhooks.py`) | Implementierung                                                                                                                                                           | Konsequenz für unseren Hono-Empfänger (`pg-boss`)                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTP-Timeout**          | `httpx.Client(..., timeout=5.0)`                                                                                                                                          | Empfänger muss synchron mit `202 Accepted` in weit unter 5 s antworten und jegliche Arbeit asynchron an `pg-boss` übergeben (`APP.md`).                          |
| **Retry-Verhalten**       | Celery `@shared_task(retry_backoff=True, autoretry_for=(httpx.HTTPStatusError,), max_retries=3)`                                                                          | Retries erfolgen nur bei 4xx/5xx-Statuscodes (max. 3 Versuche mit Backoff); keine Dead-Letter-Queue in Paperless -> Idempotenz-Key im Empfänger nötig.           |
| **Redirects & Header**    | `follow_redirects=False`; `Host`-Header wird entfernt; JSON (`as_json=True`), Form (`dict`), Raw-Body und optional `include_document=True` (`files`)                      | Keine HTTP-301/302-Weiterleitungen auf dem Webhook-Endpunkt verwenden; Authentifizierung über benutzerdefinierte Secret-Header (z. B. `X-Webhook-Secret`).       |
| **SSRF-Schutz**           | `validate_outbound_http_url` (`WEBHOOKS_ALLOWED_SCHEMES`, `WEBHOOKS_ALLOWED_PORTS`) + `PinnedHostHTTPTransport(allow_internal=settings.WEBHOOKS_ALLOW_INTERNAL_REQUESTS)` | In lokalen Docker-Compose-/CI-Netzen blockiert Paperless interne Ziel-IPs, solange `PAPERLESS_WEBHOOKS_ALLOW_INTERNAL_REQUESTS=true` nicht explizit gesetzt ist. |

Besonders zu beachten ist eine in **Discussion #14865** (Paperless-ngx 3.3.0) detailliert beschriebene **Transaktions-Race-Condition**: Der Consumer feuert das Signal `document_consumption_finished` (und damit `DOCUMENT_ADDED`-Webhooks) noch innerhalb von `with transaction.atomic():` ([disc-14865]). Ein zweiter Celery-Worker kann den Webhook daher bereits zustellen, bevor die Datenbank-Transaktion committet ist — ruft unser Empfänger sofort `GET /api/documents/{doc_id}/` auf, liefert Paperless `404 Not Found` (bzw. `count: 0` in Listen) ([disc-14865]). Der `pg-boss`-Worker muss `404`-Antworten nach einem `DOCUMENT_ADDED`-Webhook deshalb zwingend mit gestaffeltem Retry-Backoff abfangen.

### Consumption-Ordner und Pre-/Post-Consume-Skripte

Alternativ zur REST-API überwacht Paperless-ngx das Verzeichnis `PAPERLESS_CONSUMPTION_DIR` (ab v3 gesteuert über `CONSUMER_POLLING_INTERVAL`, `CONSUMER_STABILITY_DELAY`, Regex-basierte `CONSUMER_IGNORE_PATTERNS` und `CONSUMER_IGNORE_DIRS`) ([config-docs], [migration-v3]). Vor und nach dem Import lassen sich `PRE_CONSUME_SCRIPT` und `POST_CONSUME_SCRIPT` einhängen ([consumer-py]). Zwei Einschränkungen sprechen jedoch gegen Skripte als primären Integrationsweg: Sie laufen **synchron und blockierend** im Consumer-Prozess und verlangsamen bei längeren HTTP-Aufrufen die gesamte Import-Pipeline ([adv-usage]), und sie erfordern direkten Dateisystemzugriff in den Paperless-Container. Ab **v3** wurden zudem sämtliche Positionsparameter (`$1`..`$8`) entfernt — Daten werden ausschließlich über Umgebungsvariablen übergeben (`PRE`: `DOCUMENT_SOURCE_PATH`, `DOCUMENT_WORKING_PATH`, `TASK_ID`; `POST`: `DOCUMENT_ID`, `DOCUMENT_TYPE`, `DOCUMENT_CREATED`, `DOCUMENT_MODIFIED`, `DOCUMENT_ADDED`, `DOCUMENT_FILE_NAME`, `DOCUMENT_SOURCE_PATH`, `DOCUMENT_ARCHIVE_PATH`, `DOCUMENT_THUMBNAIL_PATH`, `DOCUMENT_DOWNLOAD_URL`, `DOCUMENT_THUMBNAIL_URL`, `DOCUMENT_OWNER`, `DOCUMENT_CORRESPONDENT`, `DOCUMENT_TAGS`) ([migration-v3], [consumer-py]).

### Frontend-Erweiterbarkeit (UI-Grenzen vs. Alfresco ACA & d.velop)

Im Unterschied zu Alfresco Content App (`app.extensions.json` mit `features.create`, `contextMenu`, `toolbar`) und d.velop documents ist das Angular-Frontend von Paperless-ngx eine **monolithische SPA ohne dynamisches Plugin- oder Kontextmenü-System** ([alfresco-aca-schema], [disc-12677]). Auch das Aufrufen externer Viewer oder Editoren direkt aus der Dokumentansicht erfordert mangels UI-Schnittstelle Eingriffe in den Paperless-Frontend-Quellcode (Discussion #12799) ([disc-12799]). Für unseren PDF/A-3b-Round-Trip ergeben sich dennoch drei wartungsfreie Einstiegspunkte ohne Fork der Paperless-UI:

1. **Deep-Link über ein `CustomField(url)`:** `packages/adapter-paperless` hinterlegt beim Speichern einen klickbaren Link (z. B. `https://typst.local/roundtrip?dms=paperless&docId={id}`) in einem dedizierten URL-Custom-Field am Dokument.
2. **Manuelle Workflows ab v3.5.0:** Über einen manuell auslösbaren Workflow im Dokumentenmenü lassen sich Hintergrundaktionen (z. B. Neu-Rendering oder Weiterleitung über Webhook -> `pg-boss`) direkt aus der Paperless-UI starten ([usage-docs], [changelog]).
3. **Markdown-Notizen (v3.5.0+) und Share Links:** Begleitende Hinweise oder Links lassen sich formatiert als Dokumentnotiz ablegen ([changelog]), und externe Empfänger können das unveränderte PDF/A-3b über `/api/share_links/` (`file_version: "original"`) abrufen ([disc-8345], [sharelink-gist]).

---

## 7. Docker-Compose-Betrieb und deterministisches CI-Bootstrapping

### Offizielle Compose-Varianten, Ressourcenbedarf und Wartungsbefehle

Im offiziellen Repository (`docker/compose/`) stellt das Projekt mehrere Vorlagen bereit ([setup-docs], [paperpeace]):

- **`docker-compose.postgres.yml` (Empfehlung):** `ghcr.io/paperless-ngx/paperless-ngx`, `docker.io/library/postgres:18` (wichtige Änderung ab Postgres 18: Volume-Mountpoint ist **`/var/lib/postgresql`** statt `/var/lib/postgresql/data` [disc-11076]) und `docker.io/valkey/valkey:9-alpine` ([compose-pg]).
- **`docker-compose.sqlite.yml`:** Verzichtet auf den Datenbank-Container (`PAPERLESS_DBENGINE: sqlite`) und eignet sich für extrem schlanke Einzel-Runner ([compose-sqlite], [paperpeace]).
- **`docker-compose.postgres-tika.yml`:** Ergänzt `docker.io/apache/tika:3.3.1.0` und `docker.io/gotenberg/gotenberg:8.38` (`--chromium-disable-javascript=true`, `--chromium-allow-list=^file:///tmp/.*`) sowie `PAPERLESS_TIKA_ENABLED=1` für Office-Dokumente ([compose-pg-tika]). Für reine Typst-PDF-Pipelines in Dev/CI sind beide Zusatzdienste überflüssig und sparen spürbar Arbeitsspeicher (~255 MiB allein im Leerlauf) ([paperpeace], [reddit-ram]).

Community-Messungen (`docker stats`) zeigen im Normalbetrieb ohne große OCR-Batches ca. 145–718 MiB RAM für den Webserver, ~33 MiB für PostgreSQL und ~8 MiB für den Broker — massive RAM-Spitzen entstehen erst durch Tesseract-OCR auf großen Scans ([reddit-ram]). Der offizielle Container bringt bereits einen `HEALTHCHECK` auf Port `8000` mit (`curl -fs -S -L --max-time 2 http://localhost:8000`) ([dockerfile]). Für CI-Automatisierung und Datenpflege stehen im Container über `docker compose exec -T webserver <command>` bzw. `python3 manage.py <command>` zentrale Management-Befehle bereit: `createsuperuser` (interaktiv oder automatisch per `PAPERLESS_ADMIN_*`-Env-Vars), `drf_create_token <user>`, `document_sanity_checker` (prüft Datei-Checksummen und Dateisystem-Konsistenz), `document_exporter` / `document_importer` (Hinweis: Exporte enthalten **keine** API-Tokens und erfordern beim Restore eine leere Instanz exakt derselben Paperless-Version) sowie `invalidate_cachalot` nach direkten Datenbankeingriffen ([admin-md], [disc-8515], [config-docs]).

### Gepinnte CI-Compose-Konfiguration (`docker-compose.paperless.ci.yml`)

```yaml
services:
  paperless-broker:
    image: docker.io/valkey/valkey:9-alpine
    healthcheck:
      test: ["CMD", "valkey-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 10

  paperless-db:
    image: docker.io/library/postgres:18
    environment:
      POSTGRES_DB: paperless
      POSTGRES_USER: paperless
      POSTGRES_PASSWORD: paperless-ci-password
    volumes:
      - paperless_pgdata:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U paperless -d paperless"]
      interval: 5s
      timeout: 3s
      retries: 10

  paperless:
    image: ghcr.io/paperless-ngx/paperless-ngx:3.5.1
    depends_on:
      paperless-broker:
        condition: service_healthy
      paperless-db:
        condition: service_healthy
    ports:
      - "8000:8000"
    environment:
      # Pflichtfelder ab Paperless-ngx v3
      PAPERLESS_SECRET_KEY: "ci-only-deterministic-secret-key-change-in-prod"
      PAPERLESS_DBENGINE: postgresql
      PAPERLESS_DBHOST: paperless-db
      PAPERLESS_DBNAME: paperless
      PAPERLESS_DBUSER: paperless
      PAPERLESS_DBPASS: paperless-ci-password
      PAPERLESS_REDIS: redis://paperless-broker:6379

      # Unbeaufsichtigtes Bootstrap & Netzwerk
      PAPERLESS_URL: http://localhost:8000
      PAPERLESS_CORS_ALLOWED_HOSTS: http://localhost:5173,http://localhost:3000
      PAPERLESS_ADMIN_USER: ci-admin
      PAPERLESS_ADMIN_PASSWORD: ci-admin-password
      PAPERLESS_ADMIN_MAIL: ci@example.local
      PAPERLESS_TIME_ZONE: Europe/Berlin

      # PDF/A-3b-Schutz & schnelle CI-Ausführung
      PAPERLESS_OCR_LANGUAGE: deu+eng
      PAPERLESS_OCR_MODE: ${PAPERLESS_OCR_MODE:-off}
      PAPERLESS_ARCHIVE_FILE_GENERATION: ${PAPERLESS_ARCHIVE_FILE_GENERATION:-never}
      PAPERLESS_CONSUMER_DELETE_DUPLICATES: "false"

      # API-Throughput & Docker-interne Webhooks für Integrationstests
      PAPERLESS_TOKEN_THROTTLE_RATE: "1000/min"
      PAPERLESS_WEBHOOKS_ALLOW_INTERNAL_REQUESTS: "true"
      PAPERLESS_TASK_WORKERS: "1"
      PAPERLESS_THREADS_PER_WORKER: "1"
    volumes:
      - paperless_data:/usr/src/paperless/data
      - paperless_media:/usr/src/paperless/media
    healthcheck:
      test:
        [
          "CMD",
          "curl",
          "-fs",
          "-S",
          "-L",
          "--max-time",
          "2",
          "http://localhost:8000",
        ]
      interval: 5s
      timeout: 5s
      retries: 24
      start_period: 15s

volumes:
  paperless_pgdata:
  paperless_data:
  paperless_media:
```

### Automatisierter CI-Test-Lifecycle und Dual-Matrix-Test

Für eine belastbare Integrationstest-Suite in `packages/adapter-paperless` empfiehlt sich folgender sequenzieller Ablauf:

1. **Ready-Check verifizieren:** Nach `docker compose up -d --wait` bestätigt ein unauthentifizierter Request auf `GET http://localhost:8000/api/` den Status `401` mit `"Authentication credentials"` als Nachweis, dass Django, Datenbankmigrationen und DRF einsatzbereit sind ([vigilmon]).
2. **API-Token beziehen:** Entweder rein per HTTP über `POST /api/token/` mit `{"username": "ci-admin", "password": "ci-admin-password"}` (keine Container-Exec-Rechte nötig) oder per CLI `docker compose exec -T paperless python3 manage.py drf_create_token ci-admin` ([api-docs], [disc-8515]).
3. **API-Version & Schema-Drift prüfen:** Ein erster authentifizierter Request verifiziert `X-Api-Version: 10` und `X-Version`, optional ergänzt um einen Drift-Vergleich gegen `GET /api/schema/?format=json` ([api-docs], [disc-10824], [paperless-mcp]).
4. **Test-Taxonomien & Nicht-Admin-User anlegen:** Per REST-API werden Test-Benutzer mit eingeschränkten Gruppenrechten (nicht ausschließlich Superuser!), `DocumentType`, `Correspondent`, verschachtelte `Tag`-Strukturen sowie sämtliche relevanten `CustomField`-Typen (inkl. `select` und `monetary`) provisioniert.
5. **Dualer PDF/A-3b-Regressionstest:** Der vollständige Round-Trip (`Typst CLI --pdf-standard a-3b` -> `veraPDF`-Prüfung -> `adapter.saveDocument()` -> `adapter.downloadOriginalPdf()` -> `extractEnvelope()`) läuft im Standard-CI mit `PAPERLESS_ARCHIVE_FILE_GENERATION=never` und in einem zweiten Matrix-Job mit `PAPERLESS_ARCHIVE_FILE_GENERATION=always` + `PAPERLESS_OCR_MODE=auto`. So wird automatisiert nachgewiesen, dass `?original=true` auch bei serverseitiger PDF/A-2b-Archiverzeugung ein byte-identisches PDF/A-3b inkl. `payload.json` ausliest.
6. **Integritätsprüfung:** Abschließend bestätigt `docker compose exec -T paperless document_sanity_checker` die Konsistenz von Checksummen und Dateisystem ([admin-md]).

---

## 8. Konsequenzen für DMS-neutrale Datenstruktur und Adapter-Vertrag

Damit unser Typst-Core dauerhaft DMS-agnostisch bleibt (`APP.md`, `docs/integration/README.md`), müssen die Eigenschaften von Paperless-ngx systematisch gegen unsere beiden Referenzsysteme **Alfresco Community (26.x)** und **d.velop documents** gespiegelt werden. Für d.velop documents liegen im Rahmen dieser Ausarbeitung ausschließlich die Architektur-Eckpunkte aus unserer Projektbasis (`APP.md`, `README.md`) vor; spezifische d.velop-Endpunktsignaturen verbleiben bewusst in `docs/integration/dvelop.md`.

| Adapter-Dimension                      | Paperless-ngx v3.5 (Dev & CI)                                                                                                   | Alfresco Community 26.2 (Referenz)                                                              | d.velop documents (Referenz)                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Upload- & Ingestionsmodell**         | Asynchron via Celery + Task-Polling (`POST /post_document/` -> `/api/tasks/`) ([api-docs])                                      | Synchron über REST API v1 / CMIS (sofortige Node-ID)                                            | Synchron im angemeldeten Benutzerkontext (`README.md`)      |
| **Native OIDC-Bearer-API**             | Fehlt ([disc-8354]); Workaround via `allauth.headless` oder Remote-User-Proxy ([disc-5558], [paperless-mcp])                    | Nativ ab ACS 23.2 (`identity-service`, Bearer JWT) ([alfresco-oidc], [alfresco-bearer])         | Silent SSO über Kunden-/DMS-IdP (`README.md`)               |
| **UI-Erweiterungspunkte**              | Keine SPA-Plugin-API ([disc-12677], [disc-12799]); Deep-Links über `CustomField(url)` / manuelle Workflows                      | Deklarative ACA-Extensions (`app.extensions.json`, Kontextmenü/`[New]`) ([alfresco-aca-schema]) | Start direkt aus dem DMS-Kontext (`README.md`)              |
| **Ordner- & ACL-Vererbung**            | Flaches Modell + Objekt-ACLs (`owner` + `view`/`change`); Tags max. 5 Ebenen ([usage-docs], [api-docs])                         | Hierarchischer Node-Baum + ACL-Vererbung (`isInheritanceEnabled`) ([alfresco-perms])            | Akten- und Rechtevererbung im Benutzerkontext (`README.md`) |
| **Mehrwertige & typisierte Metadaten** | 10 Custom-Field-Typen, **kein** Multi-Value pro Feldname ([models-py], [usage-docs])                                            | Typisiertes Content Model (Typen + Aspects + Multi-Value) ([alfresco-models])                   | Indexfeld-Mapping (Details in `dvelop.md`)                  |
| **Dokument-Versionierung**             | Dateiversionen (`root_document`, `_vN`), aber **geteilte** Root-Metadaten ([api-docs], [models-py])                             | Versionierung von Inhalt **und** Metadaten-Snapshots ([alfresco-versions])                      | Details in `dvelop.md`                                      |
| **Locking / Checkout**                 | Keine API-Locks                                                                                                                 | Pessimistische Locks (`POST /lock`) + CMIS-Checkout/PWC ([alfresco-lock])                       | Details in `dvelop.md`                                      |
| **Outbound-Events / Webhooks**         | HTTP-Webhooks via Celery/`httpx` (5 s Timeout, 3 Retries, SSRF-Filter, Commit-Race-Risiko #14865) ([webhooks-py], [disc-14865]) | CloudEvents 1.0 über ActiveMQ (`repo.event2`)                                                   | DMS-Webhooks -> `pg-boss` (`APP.md`, `README.md`)           |
| **Docker-CI-Eignung**                  | Sehr hoch (< 1 GB RAM im Basisbetrieb ohne Tika) ([reddit-ram])                                                                 | Gering (13–16 GB RAM Demo-Stack) ([agorum-ram], [alfresco-search-guide])                        | Nur manuelle Tests (`README.md`)                            |

Diese Asymmetrie zeigt, weshalb eine Ausrichtung des Cores am kleinsten gemeinsamen Nenner kontraproduktiv wäre: Ein auf Paperless-ngx zugeschnittener Core würde die Ordnerkontexte, UI-Einstiegspunkte und OIDC-Delegation von d.velop und Alfresco aufgeben; ein auf Alfresco zugeschnittener Core würde den Paperless-CI-Adapter an fehlender Ordner-ACL-Vererbung, fehlendem Locking und fehlendem Bearer-Auth scheitern lassen ([disc-12677], [disc-8354], [alfresco-oidc], [alfresco-perms], [alfresco-lock]). Tragfähig ist ausschließlich eine **strikt DMS-neutrale Datenschicht**, gekoppelt mit einem **Capability-getriebenen Adapter-Vertrag**.

### 8.1 Konsequenzen für `schema.json`, `payload.json` und `manifest.json`

Die folgende Spezifikation überführt die technischen Eigenheiten von Paperless-ngx im Vergleich zu Alfresco und d.velop in sieben verbindliche Gestaltungsregeln für unsere Git-verwalteten Templates (`APP.md`):

| Regelbereich                      | Verbindliche Regel für `schema.json` / `payload.json`                                                                                                                                                                     | Umsetzung im Adapter (`paperless` vs. `alfresco` / `dvelop`)                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keine DMS-IDs im PDF**          | Weder `schema.json` noch `payload.json` dürfen Paperless-IDs (`document_type: 4`, Select-Option-IDs), Alfresco-QNames (`cm:title`) oder d.velop-Kategorie-IDs enthalten, da das PDF/A-3b auch an Externe geht (`APP.md`). | Sämtliche Feld-Zuordnungen liegen außerhalb des PDFs in einer kundenspezifischen Mapping-Datei (z. B. `dms-mapping.paperless.json`).                                                                                                                      |
| **Datum vs. Zeitstempel**         | Geschäftsdaten (Rechnungs-, Vertrags-, Fälligkeitsdatum) nutzen konsistent `"type": "string", "format": "date"` (`YYYY-MM-DD`); `"format": "date-time"` nur bei echter Zeitrelevanz.                                      | Paperless nimmt für `created` und `CustomField(date)` nur `YYYY-MM-DD` an ([api-docs], [dadl-ref]); bei `date-time` kürzt der Adapter in der Kunden-Zeitzone. Alfresco trennt `d:date` und `d:datetime` ([alfresco-models]).                              |
| **Geldbeträge kanonisch**         | Geldbeträge werden fachlich neutral modelliert (z. B. `{"amount": 1490.00, "currency": "EUR"}`), niemals im Paperless-spezifischen String-Format `"EUR1490.00"`.                                                          | `adapter-paperless` serialisiert deterministisch mit exakt zwei Nachkommastellen in `"EUR1490.00"` ([dadl-ref], [serialisers-mirror]); Alfresco mappt getrennt auf `d:double` + `d:text` ([alfresco-models]).                                             |
| **Zeichenlängen (`128`-Grenze)**  | Kurze Indexfelder erhalten in `schema.json` explizit `"maxLength": 128`; längere Texte oder Markdown-Freitexte bleiben ohne dieses Limit.                                                                                 | `adapter-paperless` routet Strings `>128` Zeichen auf `CustomField(longtext)` und kürzt generierte Dokumenttitel sicher auf 128 Zeichen ([models-py], [serialisers-py], [issue-13456]).                                                                   |
| **Stabile fachliche `enum`s**     | `enum`-Werte in `schema.json` bleiben rein fachlich (stabile Codes/Labels) statt instanzspezifischer Datenbank-IDs.                                                                                                       | `adapter-paperless` löst über einen gecachten Lookup gegen `/api/custom_fields/` in `select_options[].id` auf ([api-docs], [dadl-ref], [serialisers-py]) (bei fehlender Option Abbruch oder kontrolliertes Dev/CI-Provisioning).                          |
| **Arrays & Verschachtelung**      | `schema.json` behält volle Ausdrucksstärke (Adress-Objekte, Positionstabellen für Typst und RJSF (`APP.md`)), da die vollständige `payload.json` im PDF/A-3b verbleibt.                                                   | Die Mapping-Datei projiziert nur suchrelevante Felder per JSON-Pointer in das DMS (`/customer/name` -> `correspondent`, `/offer/tags` -> `tags`); Paperless kennt keine Multi-Value-Custom-Fields (außer `documentlink`) ([models-py], [serialisers-py]). |
| **`x-internal` vs. `dmsContext`** | `x-internal`-Felder dürfen nicht `required` sein und werden vor dem PDF-Embedding gestrippt (`APP.md`); reine DMS-Ablageparameter gehören nicht in `payload.json`.                                                        | Ablageziele (Paperless `storage_path`/`tags`, Alfresco `parentNodeId`, d.velop Akten-ID) wandern in ein eigenes `dmsContext`-Objekt am Render-/Save-Request.                                                                                              |

#### Beispiel einer entkoppelten Paperless-Mapping-Konfiguration

```json
{
  "$schema": "[https://schemas.internal/dms-mapping-paperless.v1.json](https://schemas.internal/dms-mapping-paperless.v1.json)",
  "templateId": "angebot-standard",
  "target": {
    "documentTypeName": "Angebot",
    "storagePathName": "Kundenangebote",
    "staticTags": ["typst-generated"],
    "titleTemplate": "Angebot {{ /offer/number }} - {{ /customer/name }}"
  },
  "fields": [
    {
      "from": "/customer/name",
      "to": { "kind": "correspondent", "autoCreate": true }
    },
    {
      "from": "/offer/date",
      "to": { "kind": "created" }
    },
    {
      "from": "/offer/number",
      "to": {
        "kind": "custom_field",
        "name": "Angebotsnummer",
        "expectedType": "string"
      }
    },
    {
      "from": "/offer/grossTotal",
      "to": {
        "kind": "custom_field",
        "name": "Bruttobetrag",
        "expectedType": "monetary",
        "format": "currencyObjectToPaperless"
      }
    },
    {
      "from": "/offer/status",
      "to": {
        "kind": "custom_field",
        "name": "Status",
        "expectedType": "select",
        "labelMap": { "draft": "Entwurf", "sent": "Versendet" }
      }
    },
    {
      "from": "/offer/tags",
      "to": { "kind": "tags", "autoCreate": false }
    }
  ]
}
```

### 8.2 Konsequenzen für den Adapter-Vertrag (`packages/adapter-paperless`)

Aus den analysierten API-Eigenschaften und der Gegenüberstellung mit Alfresco und d.velop leitet sich der folgende schlanke TypeScript-Vertrag ab, den sowohl `packages/adapter-paperless` als auch `packages/adapter-dvelop` implementieren:

```typescript
export interface AdapterCapabilities {
  readonly asyncUploadRequiresPolling: boolean; // Paperless: true | Alfresco: false
  readonly supportsNativeOidcBearer: boolean; // Paperless: false | Alfresco: true
  readonly supportsUiExtensions: boolean; // Paperless: false | Alfresco: true
  readonly supportsFolderHierarchy: boolean; // Paperless: false | Alfresco: true
  readonly supportsLocking: boolean; // Paperless: false | Alfresco: true
  readonly versionMetadataIsShared: boolean; // Paperless: true | Alfresco: false
  readonly requiresOriginalDownloadFlag: boolean; // Paperless: true (?original=true)
}

export type DmsAuthContext =
  | { kind: "oidc-bearer"; accessToken: string; userId: string }
  | { kind: "api-token"; token: string; userId?: string }
  | { kind: "remote-user-proxy"; username: string; headerName?: string }
  | { kind: "allauth-headless"; providerId: string; idToken: string };

export interface SaveDocumentInput {
  pdfBytes: Uint8Array; // veraPDF-geprüftes PDF/A-3b
  filename: string;
  templateId: string;
  payload: Record<string, unknown>; // Validierte Fachdaten (ohne x-internal)
  dmsContext?: {
    targetContainerId?: string; // z. B. Alfresco parentNodeId / d.velop Akte
    storagePathName?: string; // Paperless storage_path
    existingDocumentId?: string; // gesetzt bei Update/neuer Version
    versionMode?: "new_document" | "append_version";
    versionLabel?: string;
    tags?: string[];
  };
}

export interface SaveDocumentResult {
  documentId: string;
  versionId?: string;
  webUrl?: string;
  duplicateOfDocumentIds?: string[]; // Paperless v3 Duplikat-Signal
  checksum?: string;
}

export interface DmsAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;

  checkHealth(
    auth: DmsAuthContext,
  ): Promise<{ ok: boolean; apiVersion: string; serverVersion?: string }>;
  saveDocument(
    auth: DmsAuthContext,
    input: SaveDocumentInput,
  ): Promise<SaveDocumentResult>;
  downloadOriginalPdf(
    auth: DmsAuthContext,
    documentId: string,
    versionId?: string,
  ): Promise<Uint8Array>;
  getDocumentSummary(
    auth: DmsAuthContext,
    documentId: string,
  ): Promise<{
    id: string;
    title: string;
    modifiedAt: string;
    canEdit: boolean;
    hasArchiveVersion: boolean;
  }>;
  searchDocuments(
    auth: DmsAuthContext,
    query: { text?: string; limit?: number; cursor?: string },
  ): Promise<{
    items: Array<{
      id: string;
      title: string;
      created?: string;
      modifiedAt?: string;
    }>;
    hasMore: boolean;
  }>;
}
```

**Transport, Versionierung und synchronisiertes Polling:** Jeder HTTP-Aufruf von `packages/adapter-paperless` sendet den festen Header `Accept: application/json; version=10`, und `checkHealth()` verifiziert beim Start `X-Api-Version >= 10` ([api-docs]). `saveDocument()` übergibt das PDF/A-3b an `POST /api/documents/post_document/` (bzw. bei explizitem `append_version` an `POST /api/documents/{id}/update_version/`) und kapselt anschließend das Polling auf `GET /api/tasks/?task_id={uuid}` mit exponentiellem Backoff (z. B. 200 ms bis 2 s, konfigurierbares Gesamt-Timeout) bis zum Endzustand `SUCCESS`, `FAILURE` oder `REVOKED` ([api-docs], [models-py]). Tritt ein Duplikatfehler auf, übersetzt der Adapter `duplicate_of` in einen typisierten `DmsDuplicateError` statt eines unspezifischen Serverfehlers ([consumer-py], [serialisers-mirror]).

**Original-Download, Round-Trip und sichere Metadaten-Updates:** `downloadOriginalPdf()` erzwingt hart kodiert `?original=true` (ggf. kombiniert mit `&version={versionId}`), sodass der Core über `extractEnvelope()` stets die unveränderte PDF/A-3b-Datei samt `payload.json` erhält und gegen das aktuelle `schema.json` validiert (`APP.md`, [api-docs], [disc-3063]). Gemäß unseren Round-Trip-Regeln bleibt das archivierte Altdokument unverändert (`APP.md`); Standardmodus von `saveDocument()` ist deshalb `versionMode: "new_document"`, weil `append_version` in Paperless die Root-Metadaten aller älteren Dateiversionen überschreibt ([api-docs]). Wird `append_version` bewusst gewählt, aktualisiert der Adapter geänderte Custom Fields nach dem Dateiupload gezielt über `POST /api/documents/bulk_edit/` mit `method: "modify_custom_fields"` (oder nach vorherigem `GET`-Merge), damit fremde Custom Fields am Dokument niemals versehentlich gelöscht werden ([api-docs], [paperless-gpt-1031]).

**Caching, Nebenläufigkeit und Authentifizierung:** Da Paperless weder Dokument-Locks wie Alfresco (`POST /nodes/{id}/lock`) kennt noch eine Transaktionsklammer über Metadaten- und Notiz-Aufrufe bietet, nutzt der Adapter den zuvor gelesenen `modified`-Zeitstempel für eine optimistische Konfliktprüfung und serialisiert Schreiboperationen pro Dokument ([issue-12749], [alfresco-lock]). Stammdaten-Lookups (`CustomField` inkl. `select_options`, `DocumentType`, `Correspondent`, `Tag`, `StoragePath`) werden kurzzeitig gecacht und bei HTTP-400-Validierungsfehlern gezielt invalidiert. Authentifizierungsseitig nutzt der Adapter für Dev und CI `api-token` (`Authorization: Token ...`), während für SSO-Umgebungen wahlweise `allauth-headless` (OIDC-Token-Tausch gegen einen gecachten `X-Session-Token` [paperless-mcp], [allauth-headless]) oder in abgeschotteten On-Prem-Umgebungen `remote-user-proxy` (`PAPERLESS_ENABLE_HTTP_REMOTE_USER_API=true` [disc-5558]) greifen. Ein globales Service-Account-Token mit nachträglicher `owner`/`set_permissions`-Zuweisung darf höchstens als explizit aktivierter Fallback dienen, weil es das Prinzip echter Benutzerkontext-Delegation durchbricht (`README.md`).

**Resilienter Webhook-Empfänger mit `pg-boss`:** Der Hono-Endpunkt `POST /webhooks/paperless` prüft ein geteiltes Secret im konfigurierten Webhook-Header, schreibt das Event (`docId`, `eventType`, `ownerUsername`) umgehend in `pg-boss` und antwortet in unter 100 ms mit `202 Accepted` — weit innerhalb des 5-Sekunden-Timeouts von Paperless `httpx` (`APP.md`, [webhooks-py]). Der nachgelagerte `pg-boss`-Worker behandelt `404`-Antworten beim Nachladen von `/api/documents/{id}/` mit gestaffelten Retries, um die in Discussion #14865 berichtete Transaktions-Race-Condition zuverlässig abzufedern ([disc-14865]).

### 8.3 Umsetzungs-Checkliste für `packages/adapter-paperless`

- [ ] HTTP-Client in `packages/adapter-paperless` mit festem Header `Accept: application/json; version=10` und Kompatibilitätsprüfung auf `X-Api-Version` implementieren ([api-docs]).
- [ ] `post_document` und `update_version` (unter Verifikation des Live-Schemas von `update_version` im CI) durch einen einheitlichen Task-Poller (`GET /api/tasks/?task_id=...`, Status `SUCCESS`/`FAILURE`/`REVOKED`, Duplikat-Erkennung) kapseln ([api-docs], [models-py], [schemathesis], [serialisers-mirror]).
- [ ] `downloadOriginalPdf()` hart auf `?original=true` (und bei Versionen `&version={versionId}`) festlegen und mit `extractEnvelope()`-Integritätsprüfung sowie Checksum-Abgleich absichern (`APP.md`, [api-docs], [disc-3063], [views-py]).
- [ ] Mapping-Engine für die entkoppelte `dms-mapping.paperless.json` inkl. Normalisierern für `date` (`YYYY-MM-DD`), `monetary` (`EUR12.34`), `string` (128-Zeichen-Schutz / `longtext`-Routing) und `select` (Label -> `option.id`) implementieren ([models-py], [dadl-ref], [serialisers-py], [serialisers-mirror]).
- [ ] Partielle Custom-Field-Updates über `POST /api/documents/bulk_edit/` (`modify_custom_fields`) oder explizites `GET` -> Merge -> `PATCH` absichern und Schreiboperationen pro Dokument serialisieren ([api-docs], [issue-12749], [paperless-gpt-1031]).
- [ ] Webhook-Ingest (`/webhooks/paperless`) mit Secret-Header-Prüfung, sofortigem `202 Accepted` (<5 s) und `pg-boss`-Retry bei `404` (Mitigation gegen Transaktions-Race-Condition #14865) anbinden ([webhooks-py], [disc-14865]).
- [ ] `docker-compose.paperless.ci.yml` (gepinnt auf Paperless-ngx `3.5.1`, Valkey 9, PostgreSQL 18 `/var/lib/postgresql`, `PAPERLESS_TOKEN_THROTTLE_RATE=1000/min`) in die CI-Pipeline aufnehmen und gegen beide Matrix-Profile (`PAPERLESS_ARCHIVE_FILE_GENERATION=never` und `always`) testen ([compose-pg], [pyproject], [disc-11076], [s-edv]).

---

## Quellen

### Offizielle Paperless-ngx-Dokumentation & Quellcode

- `api-docs` — [Paperless-ngx REST API Documentation](https://docs.paperless-ngx.com/api/): Authentifizierung, Versionierung (v9/v10), `post_document`, Versionen, `custom_field_query`, Bulk-Edit, Permissions
- `usage-docs` — [Paperless-ngx Usage Documentation](https://docs.paperless-ngx.com/usage/): Workflows, Jinja2-Template-Variablen, Custom Fields, Document Versions, Tag-Hierarchien, Global vs. Object Permissions
- `adv-usage` — [Paperless-ngx Advanced Topics](https://docs.paperless-ngx.com/advanced_usage/): Matching-Algorithmen, blockierende Pre-/Post-Consume-Skripte, Barcode-Metadaten
- `setup-docs` — [Paperless-ngx Setup Documentation](https://docs.paperless-ngx.com/setup/): Docker-Compose-Setup & GitHub-Kennzahlen
- `config-docs` — [Paperless-ngx Configuration Documentation](https://docs.paperless-ngx.com/configuration/): OCR-, Auth-/SSO-, Remote-User-, CORS-, CSRF- und Pfad-Variablen
- `config-md` — [paperless-ngx: docs/configuration.md](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/configuration.md): Defaults für `PAPERLESS_URL`, `PAPERLESS_CORS_ALLOWED_HOSTS`, `PAPERLESS_CSRF_TRUSTED_ORIGINS`
- `troubleshoot-docs` — [Paperless-ngx Troubleshooting](https://docs.paperless-ngx.com/troubleshooting/): Consumer, Broker und Task-Processor
- `dev-docs` — [Paperless-ngx Development Documentation](https://docs.paperless-ngx.com/development/): Angular-Frontend & Parser-Plugin-Framework (`paperless_ngx.parsers`, `paperless_ngx.date_parsers`)
- `admin-md` — [paperless-ngx: docs/administration.md](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/administration.md): Management-Commands (`document_exporter`, `document_importer`, `createsuperuser`, `document_sanity_checker`, `invalidate_cachalot`)
- `migration-v3` — [Paperless-ngx Migration Guide v3](https://docs.paperless-ngx.com/migration-v3/): Breaking Changes, OCR/Archive-Trennung, Tantivy, Env-Var-Umbenennungen, `x86-64-v2`
- `changelog` — [Paperless-ngx Changelog](https://docs.paperless-ngx.com/changelog/): Releases v2.x bis v3.5.1 (manuelle Workflows, Markdown-Notizen, `ocrmypdf` 17.12, Dokumentversionen)
- `dockerfile` — [paperless-ngx: Dockerfile](https://github.com/paperless-ngx/paperless-ngx/blob/dev/Dockerfile): Python 3.14 (`uv`), `s6-overlay` 3.2.2.0, OCR/PDF-Toolchain, Port `8000`, `HEALTHCHECK`
- `pyproject` — [paperless-ngx: pyproject.toml](https://github.com/paperless-ngx/paperless-ngx/blob/dev/pyproject.toml): `PAPERLESS_TOKEN_THROTTLE_RATE`
- `compose-pg` — [paperless-ngx: docker-compose.postgres.yml](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.postgres.yml): Valkey 9, PostgreSQL 18 (`/var/lib/postgresql`), `PAPERLESS_DBENGINE: postgresql`
- `compose-sqlite` — [paperless-ngx: docker-compose.sqlite.yml](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.sqlite.yml): Minimal-Stack mit SQLite & Valkey 9
- `compose-pg-tika` — [paperless-ngx: docker-compose.postgres-tika.yml](https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.postgres-tika.yml): Apache Tika `3.3.1.0` & Gotenberg `8.38`
- `webhooks-py` — [paperless-ngx: src/documents/workflows/webhooks.py](https://github.com/paperless-ngx/paperless-ngx/blob/dev/src/documents/workflows/webhooks.py): Celery-Retries, `httpx` 5s-Timeout, `follow_redirects=False`, SSRF/`PinnedHostHTTPTransport`
- `serialisers-py` — [paperless-ngx: src/documents/serialisers.py](https://github.com/paperless-ngx/paperless-ngx/blob/dev/src/documents/serialisers.py): `DocumentSerializer`, `CustomFieldInstanceSerializer`, `PaperlessTaskSerializer`
- `serialisers-mirror` — [paperless-ngx Source Mirror: serialisers.py](https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/serialisers.py): `DOCUMENTLINK`-`remove_doclink`, `monetary_validator`, Task-Ergebnisstrings
- `models-py` — [paperless-ngx Source Mirror: models.py](https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/models.py): `Document`, `CustomField`, `CustomFieldInstance`, `WorkflowTrigger`, `WorkflowAction`, `PaperlessTask`
- `consumer-py` — [paperless-ngx Source Mirror: consumer.py](https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/consumer.py): Consumption-Pipeline, Checksum-Duplikate, `should_produce_archive()`, Versionierung, Pre-/Post-Consume-Env-Vars
- `views-py` — [paperless-ngx Source Mirror: views.py](https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/views.py): `original`-Parameter, `metadata`-Struktur, `FileResponse` / RFC 5987

### GitHub Issues, Discussions & Ökosystem-Quellen

- `issue-4724` — [paperless-ngx Issue #4724](https://github.com/paperless-ngx/paperless-ngx/issues/4724): OCRmyPDF & Erhalt eingebetteter XRechnung-/XML-Daten
- `issue-5062` — [paperless-ngx Issue #5062](https://github.com/paperless-ngx/paperless-ngx/issues/5062): HTTP 500 bei `"custom_fields": null`
- `issue-12749` — [paperless-ngx Issue #12749](https://github.com/paperless-ngx/paperless-ngx/issues/12749): Race Condition zwischen `PATCH /documents/{id}/` und `POST /notes/`
- `issue-13456` — [paperless-ngx Issue #13456](https://github.com/paperless-ngx/paperless-ngx/issues/13456): `longtext` (`value_long_text` ohne 128-Zeichen-Limit)
- `issue-13656` — [paperless-ngx Issue #13656](https://github.com/paperless-ngx/paperless-ngx/issues/13656): OIDC-Group-Sync-Verhalten bei parallelen Logins (v3.0.5)
- `disc-3063` — [paperless-ngx Discussion #3063](https://github.com/paperless-ngx/paperless-ngx/discussions/3063): Download der Originaldatei via `?original=true`
- `disc-4553` — [paperless-ngx Discussion #4553](https://github.com/paperless-ngx/paperless-ngx/discussions/4553): `PAPERLESS_ENABLE_HTTP_REMOTE_USER_API` mit Traefik/Authelia
- `disc-5558` — [paperless-ngx Discussion #5558](https://github.com/paperless-ngx/paperless-ngx/discussions/5558): OAuth2/OIDC-Proxy & Opt-in `PAPERLESS_ENABLE_HTTP_REMOTE_USER_API`
- `disc-8345` — [paperless-ngx Discussion #8345](https://github.com/paperless-ngx/paperless-ngx/discussions/8345): Share Links mit `file_version: "original"` ohne Archivdatei
- `disc-8354` — [paperless-ngx Discussion #8354](https://github.com/paperless-ngx/paperless-ngx/discussions/8354): Feature-Request für OIDC-Bearer-Tokens an der REST-API
- `disc-8478` — [paperless-ngx Discussion #8478](https://github.com/paperless-ngx/paperless-ngx/discussions/8478): `django-cachalot`-Caching & PATCH-Verhalten
- `disc-8515` — [paperless-ngx Discussion #8515](https://github.com/paperless-ngx/paperless-ngx/discussions/8515): `python3 manage.py drf_create_token`
- `disc-10824` — [paperless-ngx Discussion #10824](https://github.com/paperless-ngx/paperless-ngx/discussions/10824): OpenAPI-Schema-Abruf via `/api/schema/?format=json`
- `disc-11076` — [paperless-ngx Discussion #11076](https://github.com/paperless-ngx/paperless-ngx/discussions/11076): PostgreSQL-18-Mountpoint `/var/lib/postgresql`
- `disc-11271` — [paperless-ngx Discussion #11271](https://github.com/paperless-ngx/paperless-ngx/discussions/11271): Drift zwischen `/api/schema/` und Laufzeitverhalten bei Client-Generierung
- `disc-12677` — [paperless-ngx Discussion #12677](https://github.com/paperless-ngx/paperless-ngx/discussions/12677): Angular-SPA ohne dynamisches Frontend-Plugin-System
- `disc-12799` — [paperless-ngx Discussion #12799](https://github.com/paperless-ngx/paperless-ngx/discussions/12799): Grenzen von Parser-Plugins (keine UI-Hooks, keine Custom-Field-/Tag-API)
- `disc-13855` — [paperless-ngx Discussion #13855](https://github.com/paperless-ngx/paperless-ngx/discussions/13855): `allauth.headless.urls` unter `/api/auth/headless/`
- `disc-14538` — [paperless-ngx Discussion #14538](https://github.com/paperless-ngx/paperless-ngx/discussions/14538): Granian-Worker & v3-Startverhalten
- `disc-14652` — [paperless-ngx Discussion #14652](https://github.com/paperless-ngx/paperless-ngx/discussions/14652): `media/media.lock`-Contention bei parallelen Bulk-Edits & Trash-Restores
- `disc-14865` — [paperless-ngx Discussion #14865](https://github.com/paperless-ngx/paperless-ngx/discussions/14865): Webhook-Ausführung vor DB-Transaction-Commit (`404`-Race-Condition)
- `disc-index` — [paperless-ngx GitHub Discussions](https://github.com/paperless-ngx/paperless-ngx/discussions): Offener Feature-Request für mehrere Korrespondenten pro Dokument
- `erechnung-plugin` — [bitbetterde/paperless-ngx-erechnung](https://github.com/bitbetterde/paperless-ngx-erechnung): ZUGFeRD-/Factur-X-PDF/A-3-Pass-Through & Parser-Plugin-Architektur
- `paperless-mcp` — [OrellBuehler/paperless-mcp](https://github.com/OrellBuehler/paperless-mcp): Headless-OIDC-Endpoint (`/api/auth/headless/app/v1/auth/provider/token`) & OpenAPI-Drift-Check
- `barryw-mcp` — [barryw/PaperlessMCP](https://github.com/barryw/PaperlessMCP): Download-Standard `original=false` (Archiv) vs. `original=true`
- `knuckles-mcp` — [Knuckles-Team/paperless-ngx-mcp](https://github.com/Knuckles-Team/paperless-ngx-mcp/blob/main/README.md): Live-OpenAPI-Schema via `GET /api/schema/`
- `paperless-gpt-1031` — [icereed/paperless-gpt Issue #1031](https://github.com/icereed/paperless-gpt/issues/1031): Replace-Semantik von `custom_fields` bei `PATCH` (v3.0.4)
- `paperless-go-39` — [ventouxlabs/paperless-go Issue #39](https://github.com/ventouxlabs/paperless-go/issues/39): Trash-API (`GET`/`POST /api/trash/` mit `restore`|`empty`)
- `allauth-headless` — [django-allauth Headless OpenAPI Specification](https://docs.allauth.org/en/dev/headless/openapi-specification/): `X-Session-Token`-Handling
- `dadl-ref` — [DADL Paperless-ngx API Reference](https://www.dadl.ai/d/paperless-ngx/): Custom-Field-Formate, `select_options`-Replace-Semantik, `ui_settings`, Maskierung von Webhook-Headern
- `skills-ref` — [SkillsDirectory: oo-paperless-ngx](https://www.skillsdirectory.com/skills/oomol-lab-oo-paperless-ngx): Berechtigungsprüfungen, `PATCH`-Listen-Ersatz, Delete-Semantik
- `sharelink-gist` — [GitHub Gist: Paperless-ngx ShareLink API](https://gist.github.com/roelven/c30e9bcccf2222462f3d939b6e9a6261): `/api/share_links/`-Payload (`slug`, `expiration`, `document`, `file_version`)
- `schemathesis` — [Schemathesis Paperless Benchmark Report](https://workbench.schemathesis.io/coverage/paperless-benchmark/schemathesis-report/index.html): Undokumentierter Statuscode auf `POST /api/documents/{id}/update_version/`
- `gladys-doc` — [Gladys Assistant: Paperless-ngx Integration](https://gladysassistant.com/docs/integrations/external/paperless-ngx/): API-Token-Widerruf bei Neuerstellung & Sichtbarkeitsmodell
- `ocrskill` — [OCRSkill: Paperless-ngx OCR Settings](https://ocrskill.com/blog/paperless-ngx-ocr): `PAPERLESS_OCR_MODE`-Modi & `PAPERLESS_OCR_OUTPUT_TYPE` (`pdfa` = PDF/A-2b)
- `pdfa-wiki` — [Wikipedia: PDF/A](https://en.wikipedia.org/wiki/PDF/A): ISO 19005-2 (PDF/A-2) vs. ISO 19005-3 (PDF/A-3 mit Embedded Files)
- `vigilmon` — [Vigilmon: Paperless-ngx Monitoring Tutorial](https://vigilmon.online/blog/paperless-ngx-monitoring-tutorial): API-Alive-Check via HTTP `401` auf `/api/`
- `reddit-ram` — [Reddit r/Paperlessngx: Memory Usage](https://www.reddit.com/r/Paperlessngx/comments/1pbawmn/paperless_memory_usage/): `docker stats`-RAM-Werte & Tesseract-OCR-Spitzen
- `paperpeace` — [PaperPeace: Paperless-ngx installieren](https://paperpeace.app/paperless-ngx-installieren): Übersicht der Compose-Varianten & Tika-Overhead
- `s-edv` — [s-edv: Paperless-ngx 3.5.1 Docker-Anleitung](https://s-edv.com/anleitungen/paperless-ngx-dokumentenverwaltung-ocr-docker): Version-Pinning `3.5.1`, Secret Key, Reverse-Proxy
- `licenses-csv` — [GitHub: licensure/licenses.csv](https://github.com/surprisetalk/licensure/blob/main/licenses.csv): GPL-3.0-Lizenz von `paperless-ngx/paperless-ngx`
- `csdn-remote` — [CSDN: Paperless-ngx Remote-User Header](https://blog.csdn.net/gitblog_00676/article/details/152387303): Standard-Header `HTTP_REMOTE_USER`

### Referenz-Quellen zum Vergleich mit Alfresco Community

- `alfresco-oidc` — [Hyland Docs: Alfresco Identity Service Configuration Properties](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.5/Alfresco-Content-Services/Administer/Manage-Security/Authentication-and-sync/How-is-Alfresco-Office-Services-related-to-external-authentication/Configure-Identity-Service/Identity-Service-configuration-properties): OIDC-Support ab ACS 23.2
- `alfresco-bearer` — [PyPI: python-alfresco-mcp-server](https://pypi.org/project/python-alfresco-mcp-server/): OAuth2/OIDC-Bearer-Tokens an der Alfresco REST API
- `alfresco-aca-schema` — [Alfresco/alfresco-content-app: extension.schema.json](https://github.com/Alfresco/alfresco-content-app/blob/develop/extension.schema.json): ACA UI-Extension-Points
- `alfresco-perms` — [Hyland Docs: Alfresco Node Permissions](https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.3/Alfresco-Content-Services/Develop/Out-of-Process-Extension-Points/REST-API-Java-Wrapper/Managing-Folders-and-Files/Getting-and-Setting-Permissions-for-a-Folder-or-File?contentId=VfADBNYPobLqVysR24tpUg): `PermissionsInfo` & `isInheritanceEnabled`
- `alfresco-lock` — [Ballerina Alfresco Connector](https://central.ballerina.io/ballerinax/alfresco/latest): `NodeBodyLock` (`ALLOW_OWNER_CHANGES`, `EPHEMERAL`, `timeToExpire`)
- `alfresco-models` — [Alfresco Docs: Content Models](https://www.alfresco.com/abn/process-automation/docs/model/content-models/): Typen, Aspects & Property-Datentypen
- `alfresco-versions` — [acs-rest-api-java-client: VersionsApi.md](https://github.com/gravitonian/acs-rest-api-java-client/blob/master/docs/VersionsApi.md): Versionierung inkl. Metadaten-Snapshots
- `agorum-ram` — [agorum: Open-Source-DMS-Vergleich](https://www.agorum.com/blog/open-source-dms-vergleich-fuer-organisationen): Alfresco Community 26.2 Docker-Beispiel >= 13 GB RAM
- `alfresco-search-guide` — [Hyland Community: The Definitive Guide to Alfresco Search Community](https://community.hyland.com/discussion/500354/the-definitive-guide-to-alfresco-search-community): ACS 26.2 + OpenSearch Compose-Stack (`--ram=16`)

[api-docs]: https://docs.paperless-ngx.com/api/
[usage-docs]: https://docs.paperless-ngx.com/usage/
[adv-usage]: https://docs.paperless-ngx.com/advanced_usage/
[setup-docs]: https://docs.paperless-ngx.com/setup/
[config-docs]: https://docs.paperless-ngx.com/configuration/
[config-md]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/configuration.md
[troubleshoot-docs]: https://docs.paperless-ngx.com/troubleshooting/
[dev-docs]: https://docs.paperless-ngx.com/development/
[admin-md]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docs/administration.md
[migration-v3]: https://docs.paperless-ngx.com/migration-v3/
[changelog]: https://docs.paperless-ngx.com/changelog/
[dockerfile]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/Dockerfile
[pyproject]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/pyproject.toml
[compose-pg]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.postgres.yml
[compose-sqlite]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.sqlite.yml
[compose-pg-tika]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/docker/compose/docker-compose.postgres-tika.yml
[webhooks-py]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/src/documents/workflows/webhooks.py
[serialisers-py]: https://github.com/paperless-ngx/paperless-ngx/blob/dev/src/documents/serialisers.py
[serialisers-mirror]: https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/serialisers.py
[models-py]: https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/models.py
[consumer-py]: https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/consumer.py
[views-py]: https://repo.physnotes.com/github/selfhosted/paperless-ngx-paperless-ngx/src/documents/views.py
[issue-4724]: https://github.com/paperless-ngx/paperless-ngx/issues/4724
[issue-5062]: https://github.com/paperless-ngx/paperless-ngx/issues/5062
[issue-12749]: https://github.com/paperless-ngx/paperless-ngx/issues/12749
[issue-13456]: https://github.com/paperless-ngx/paperless-ngx/issues/13456
[issue-13656]: https://github.com/paperless-ngx/paperless-ngx/issues/13656
[disc-3063]: https://github.com/paperless-ngx/paperless-ngx/discussions/3063
[disc-4553]: https://github.com/paperless-ngx/paperless-ngx/discussions/4553
[disc-5558]: https://github.com/paperless-ngx/paperless-ngx/discussions/5558
[disc-8345]: https://github.com/paperless-ngx/paperless-ngx/discussions/8345
[disc-8354]: https://github.com/paperless-ngx/paperless-ngx/discussions/8354
[disc-8478]: https://github.com/paperless-ngx/paperless-ngx/discussions/8478
[disc-8515]: https://github.com/paperless-ngx/paperless-ngx/discussions/8515
[disc-10824]: https://github.com/paperless-ngx/paperless-ngx/discussions/10824
[disc-11076]: https://github.com/paperless-ngx/paperless-ngx/discussions/11076
[disc-11271]: https://github.com/paperless-ngx/paperless-ngx/discussions/11271
[disc-12677]: https://github.com/paperless-ngx/paperless-ngx/discussions/12677
[disc-12799]: https://github.com/paperless-ngx/paperless-ngx/discussions/12799
[disc-13855]: https://github.com/paperless-ngx/paperless-ngx/discussions/13855
[disc-14538]: https://github.com/paperless-ngx/paperless-ngx/discussions/14538
[disc-14652]: https://github.com/paperless-ngx/paperless-ngx/discussions/14652
[disc-14865]: https://github.com/paperless-ngx/paperless-ngx/discussions/14865
[disc-index]: https://github.com/paperless-ngx/paperless-ngx/discussions
[erechnung-plugin]: https://github.com/bitbetterde/paperless-ngx-erechnung
[paperless-mcp]: https://github.com/OrellBuehler/paperless-mcp
[barryw-mcp]: https://github.com/barryw/PaperlessMCP
[knuckles-mcp]: https://github.com/Knuckles-Team/paperless-ngx-mcp/blob/main/README.md
[paperless-gpt-1031]: https://github.com/icereed/paperless-gpt/issues/1031
[paperless-go-39]: https://github.com/ventouxlabs/paperless-go/issues/39
[allauth-headless]: https://docs.allauth.org/en/dev/headless/openapi-specification/
[dadl-ref]: https://www.dadl.ai/d/paperless-ngx/
[skills-ref]: https://www.skillsdirectory.com/skills/oomol-lab-oo-paperless-ngx
[sharelink-gist]: https://gist.github.com/roelven/c30e9bcccf2222462f3d939b6e9a6261
[schemathesis]: https://workbench.schemathesis.io/coverage/paperless-benchmark/schemathesis-report/index.html
[gladys-doc]: https://gladysassistant.com/docs/integrations/external/paperless-ngx/
[ocrskill]: https://ocrskill.com/blog/paperless-ngx-ocr
[pdfa-wiki]: https://en.wikipedia.org/wiki/PDF/A
[vigilmon]: https://vigilmon.online/blog/paperless-ngx-monitoring-tutorial
[reddit-ram]: https://www.reddit.com/r/Paperlessngx/comments/1pbawmn/paperless_memory_usage/
[paperpeace]: https://paperpeace.app/paperless-ngx-installieren
[s-edv]: https://s-edv.com/anleitungen/paperless-ngx-dokumentenverwaltung-ocr-docker
[licenses-csv]: https://github.com/surprisetalk/licensure/blob/main/licenses.csv
[csdn-remote]: https://blog.csdn.net/gitblog_00676/article/details/152387303
[alfresco-oidc]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.5/Alfresco-Content-Services/Administer/Manage-Security/Authentication-and-sync/How-is-Alfresco-Office-Services-related-to-external-authentication/Configure-Identity-Service/Identity-Service-configuration-properties
[alfresco-bearer]: https://pypi.org/project/python-alfresco-mcp-server/
[alfresco-aca-schema]: https://github.com/Alfresco/alfresco-content-app/blob/develop/extension.schema.json
[alfresco-perms]: https://docs.hyland.com/r/Alfresco/Alfresco-Content-Services/23.3/Alfresco-Content-Services/Develop/Out-of-Process-Extension-Points/REST-API-Java-Wrapper/Managing-Folders-and-Files/Getting-and-Setting-Permissions-for-a-Folder-or-File?contentId=VfADBNYPobLqVysR24tpUg
[alfresco-lock]: https://central.ballerina.io/ballerinax/alfresco/latest
[alfresco-models]: https://www.alfresco.com/abn/process-automation/docs/model/content-models/
[alfresco-versions]: https://github.com/gravitonian/acs-rest-api-java-client/blob/master/docs/VersionsApi.md
[agorum-ram]: https://www.agorum.com/blog/open-source-dms-vergleich-fuer-organisationen
[alfresco-search-guide]: https://community.hyland.com/discussion/500354/the-definitive-guide-to-alfresco-search-community
