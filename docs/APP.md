# Git-basiertes Template Management (Typst + PDF/A-3)

Leichtgewichtige, self-hosting-fähige (BaaS-freie) Alternative zu Office-Server-Lösungen wie Omnidocs auf Basis von **Typst**, **Git** und **PDF/A-3b** mit eingebetteter JSON-Datenschicht.

## 1. Infrastruktur (1 Instanz pro Kunde)

Die Installation besteht aus zwei Laufzeitkomponenten.

- **App-Service (Bun + Hono + Typst-CLI):** hält lokale Git-Klone (Sync per Deploy Key & Push-Webhook `POST /api/webhooks/git/{templateRepoId}`, signiert per HMAC oder GitLab-Token, ohne S3), liefert Templates/Fonts aus und bündelt Rendering, Formular-UI, MCP-Server und DMS-Adapter.
- **PostgreSQL:** persistiert Better Auth (SSO, RBAC, MCP-OAuth), Audit-Logs und `pg-boss` (transaktionale Job-Queue für Massen-Renders & DMS-Webhooks; keine Template-Duplikate in der DB).

Optional meldet NeoReport jedes fertige oder fehlgeschlagene PDF eines Auftrags an RabbitMQ (`RABBITMQ_URL`). Der Topic Exchange `neoreport.events` verteilt `render.succeeded` und `render.failed` mit IDs, Status, Dateiname und Zeitpunkt ([AsyncAPI](asyncapi.yaml)). Das PDF holt der Empfänger über die API ab. Dafür braucht er den API-Schlüssel, mit dem der Auftrag erstellt wurde. Ein Event kann mehrfach ankommen, die `message_id` bleibt dabei gleich ([ADR 0017](decisions/0017-render-events-ueber-rabbitmq.md)).

Rechnungen aus CSV, JSON und XRechnung importiert ein optionaler Apache-Camel-Prozess über die Batch-API ([Start](../README.md#rechnungsimport-mit-apache-camel), [ADR 0016](decisions/0016-rechnungsimport-mit-camel.md)).

Zum Herunterladen erzeugte PDFs aus Formular und Serienbrief legt der App-Service im Volume `pdf-data` ab (`PDF_STORAGE_DIR`). Abrufen kann sie nur das erzeugende Konto über die API, standardmäßig 7 Tage lang (`PDF_RETENTION_DAYS`) und bis zusammen 1 GiB (`PDF_MAX_MIB`). Passt ein neues PDF nicht mehr hinein, fallen die ältesten zuerst weg. Ins DMS abgelegte PDFs bleiben nur im DMS ([ADR 0009](decisions/0009-pdf-ablage-im-volume.md)).

### Erster Admin

1. Erzeuge mit `bun run init-env` die Konfiguration. Das Skript fragt die öffentliche Adresse der Instanz (`BETTER_AUTH_URL`) und deinen OIDC-Anbieter ab. Starte die Instanz mit `docker compose up -d --wait`.
2. Führe `docker compose exec app bun run admin:setup` aus. Ohne Docker genügt `bun run admin:setup` mit der Konfiguration der laufenden Instanz. Halte den Link geheim. Er gilt fünf Minuten und ersetzt den vorherigen Link.
3. Öffne den Link, melde dich per OIDC an und prüfe das angezeigte Konto. Bestätige mit **Als ersten Admin einrichten**. Das Protokoll erfasst die Rollenvergabe.

Für die automatische Einrichtung setzt du vor dem Start auf allen App-Servern denselben `OIDC_ISSUER` und `BOOTSTRAP_ADMIN_SUBJECT`. Verwende die exakten Claims `iss` und `sub`. Dann ist die Einrichtung per Link gesperrt. Die erste Anmeldung dieses Kontos vergibt die Rolle. Entferne anschließend `BOOTSTRAP_ADMIN_SUBJECT`.

Die App-Server einer Instanz koordinieren die Vergabe über PostgreSQL. Sobald ein Admin existiert, sind beide Wege gesperrt. Weitere Admins vergibst du unter **Verwaltung → Berechtigungen → Rollen**. Bei einem verlorenen Zugang hilft die [Wiederherstellung](#oidc-anbieter-wechseln).

### Vorlagenquellen

Neue OIDC-Konten erhalten die Rolle `member`. Alle Konten mit einer Identität beim aktiven Anbieter gehören automatisch zur schreibgeschützten Gruppe **Alle OIDC-Mitglieder** (`oidc-members`). Eine reine DMS-Anmeldung zählt dafür nicht.

Das [Standard-Repository](https://github.com/dasultras/NeoReport-Vorlagen) gibt dieser Gruppe in den Ordnern für Arbeitszeugnis, Geschäftsbrief und Rechnung jeweils `{"grants":{"oidc-members":["use"]}}`. Neue Ordner daneben bleiben privat. Unterordner erben die Freigabe. Wenn du eine Vorlage kopierst, prüfe die kopierte `access.json` vor der Veröffentlichung.

Unter **Verwaltung → Vorlagen & Repositories** speicherst du ID, Name, HTTPS-Adresse ohne Zugangsdaten und Branch in PostgreSQL. Die ID bleibt gleich, wenn sich Name oder Git-Host ändern. Verwende eine neue ID für ein fachlich anderes Repository.

Alternativ provisionierst du einzelne oder alle Quellen per Environment. Beispiel für zwei Teams mit eigenen Branches und einem gemounteten Deploy Key.

```sh
export TEMPLATE_REPOSITORIES='[{"id":"hr","name":"Personal","url":"git@example.org:hr/vorlagen.git","sshKeyFile":"/run/secrets/hr","knownHostsFile":"/run/secrets/known_hosts"},{"id":"service","name":"Bürgerservice","url":"https://example.org/service/templates.git","branch":"release"}]'
```

- Ohne Eintrag gilt die UI-Konfiguration. Ein Eintrag ersetzt die gesamte Konfiguration derselben ID und sperrt sie in der UI und API. Entfernst du ihn und startest neu, gilt wieder der gespeicherte Stand. `[]` lässt alle gespeicherten Quellen aktiv.
- Der Branch ist standardmäßig `main`. Optional setzt du pro Quelle `pushUrl` für MCP und `webhookSecret` für den signierten Webhook. Zugangsdaten gehören nicht ins UI.
- Unter **Verwaltung → Berechtigungen → Gruppen** legst du die Personalabteilung mit Schlüssel `personal` an und wählst ihre Mitglieder. Öffne **Freigaben** und wähle im Repository `hr` den Ordner `templates/vertraege`. Ohne bestehende Regel klickst du auf **Regel erstellen**. Über **+ Gruppe** wählst du die Personalabteilung und aktivierst **Nutzen**. Das ergibt `{"grants":{"personal":["use"]}}` in der dortigen `access.json`.
- Für externe Mitglieder ordnest du unter **Externe Gruppen** den genauen Namen aus dem OIDC-Claim `groups` zu, etwa `HR-DE`. NeoReport erwartet eine Liste von Zeichenketten. Nur Zuordnungen zum aktiven Issuer gelten. Die Anmeldung erfordert OIDC Discovery mit JWKS und ID Token. Das Konto ist an Issuer und Subject gebunden. Eine gleiche E-Mail-Adresse verbindet keine Konten.
- Bei der Anmeldung ersetzt eine bestätigte Liste den bisherigen Nachweis. Eine leere Liste entzieht alle externen Mitgliedschaften dieser Identität. Fehlt der Claim oder fällt der Anbieter aus, gilt der letzte Nachweis bis zum früheren Ablauf von ID Token und bekanntem Access Token. Danach ist eine neue Anmeldung nötig. Die API prüft die Gültigkeit bei jedem Zugriff. PostgreSQL löscht abgelaufene Nachweise beim Start und jede Minute. Manuelle Mitgliedschaften und Zuordnungen bleiben bestehen.
- Bei **Geerbt von** öffnest du über den Ordnernamen die Quelle. **Hier anpassen** kopiert die gesamte geerbte Regel. Ab dann gelten Änderungen der Quelle hier erst wieder, wenn du **Wieder erben** wählst. **Niemanden freigeben** setzt eine leere Regel und sperrt damit auch Unterordner ohne eigene Regel.
- Klicke auf eine Gruppe, um ihre Mitglieder zu sehen. **Zugriff im Überblick** zeigt pro Recht, wer es über welche Gruppen erhält und was sich im Entwurf ändert. Unter **Benutzer** siehst du die aktiven Rechte mit Regelpfad.
- Du bearbeitest jeweils einen Ordner. Der lokale Entwurf bleibt bis zum Verlassen der Seite erhalten. **Änderungen prüfen** zeigt alle Änderungen im Repository, auch außerhalb des Filters. **Zur Prüfung einreichen** schreibt einen Commit unter `neoreport/reviews/` in die Quelle. Eine zweite Person mit Administrationsrechten veröffentlicht ihn. Bis dahin gilt der bisherige Stand. Bei geändertem Zielbranch synchronisierst du die Quelle und prüfst die Änderungen erneut. Pro Repository kann eine Änderung der Freigaben zur Prüfung vorliegen.
- Für die Veröffentlichung braucht NeoReport Schreibzugriff auf die Quelle und einen Git-Server mit atomarem Push. Beschränke direkte Änderungen am Zielbranch. Ein Sync übernimmt gültige Änderungen aus Git auch dann, wenn sie außerhalb von NeoReport entstanden sind.
- Meldet NeoReport nach einer Veröffentlichung, dass der Abgleich aussteht (HTTP 202), ist der Commit bereits in Git. Synchronisiere die Quelle erneut. Beim Sync, beim Neustart und beim erneuten Veröffentlichen schließt NeoReport die offene Prüfung ab, wenn der Zielbranch genau auf dem geprüften Commit steht und die Review-Referenz fehlt.
- Die nächste `access.json` bis zum Repository-Root gilt vollständig. `{"grants":{}}` sperrt den Teilbaum. Ohne Regel bleibt die Auswahl leer, auch für Admins. Unbekannte Gruppen, ungültige Regeln oder Vorlagen und fehlgeschlagene Syncs sperren die betroffene Quelle bis zum nächsten erfolgreichen Sync. NeoReport versucht es jede Minute erneut. Den Grund siehst du im Log und mit der Berechtigung „Repositories“ unter **Vorlagen & Repositories**, ohne Zugangsdaten und Pfade.
- NeoReport startet, ohne auf die Quellen zu warten. Bis der erste Klon fertig ist, fehlen deren Vorlagen im Katalog, und Serienbriefe bleiben in der Warteschlange. Einen Git-Aufruf ohne Lebenszeichen bricht NeoReport nach 60 Sekunden ab.
- API, Serienbrief, PDF und MCP referenzieren das Paar `templateRepoId` und `templateId`. MCP liefert die bearbeitbaren Quellen über `list_repositories`. Die Repository-ID im DMS bleibt unabhängig. Das DMS prüft seine eigenen Dokumentrechte.

### OIDC-Anbieter wechseln

1. Öffne **Verwaltung → Zugänge → Anbieter wechseln** und registriere die angezeigte Callback-URL beim neuen Anbieter. Trage Issuer, Client-ID und gegebenenfalls das Client-Secret ein. NeoReport verschlüsselt das Secret mit `BETTER_AUTH_SECRET`. Bis zur Aktivierung läuft die Anmeldung über den bisherigen Anbieter.
2. Wähle **Neues Konto verknüpfen** und melde dich beim neuen Anbieter an. Teile den Link mit den übrigen Benutzern. Jede Person bestätigt ihr bisheriges Konto und die neue Identität. Der Nachweis gilt 24 Stunden. Eine bereits vergebene Identität lässt sich so keinem anderen Konto zuweisen.
3. Aktiviere den Anbieter aus derselben Admin-Sitzung, mit der du die neue Identität bestätigt hast. Beim Abbruch verfallen alle vorbereiteten Verknüpfungen. Beim Wechsel enden die Sitzungen. MCP-Clients brauchen eine neue Einwilligung und bisherige Gruppennachweise verfallen. Ordne externe Gruppen dem neuen Issuer zu. Lokale Gruppen, Rollen und Vorlagenfreigaben bleiben erhalten.

Sobald du eine der Variablen `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` oder `OIDC_DISCOVERY_URL` setzt, ist die Konfiguration in der UI gesperrt. Für einen vorbereiteten Wechsel per Deployment gehst du so vor.

1. Behalte die bisherigen Werte für `OIDC_ISSUER` und `OIDC_CLIENT_ID` bei. Setze zusätzlich `OIDC_NEXT_ISSUER` und `OIDC_NEXT_CLIENT_ID`, bei Bedarf auch `OIDC_NEXT_DISCOVERY_URL` und `OIDC_NEXT_CLIENT_SECRET`. Registriere die Callback-URL beim Zielanbieter und starte NeoReport neu.
2. Teile den Link aus **Verwaltung → Zugänge**. Verknüpfe die Konten wie oben beschrieben. Mindestens ein verknüpfter Systemadmin muss bis zum Wechsel angemeldet bleiben.
3. Übernimm innerhalb von 24 Stunden die Zielwerte in die entsprechenden `OIDC_*`-Variablen. Entferne die `OIDC_NEXT_*`-Variablen und starte NeoReport neu. Wenn das Ziel abweicht oder der Admin-Nachweis fehlt, bricht der Start ab. Stelle die bisherige Konfiguration einschließlich Ziel wieder her und prüfe die Verknüpfungen.

Um die Vorbereitung abzubrechen, entferne nur die `OIDC_NEXT_*`-Variablen und starte neu. Ein direkter Wechsel ohne Vorbereitung übernimmt keine neuen Verknüpfungen. Halte dafür die lokale ID eines Systemadmins und Zugriff auf die Serverkonsole bereit. Ohne Environment-Vorgaben gilt wieder der in der UI aktivierte Anbieter oder die Entwicklungskonfiguration.

**Ausgesperrt?** Führe auf dem Server mit der Datenbank der Instanz `bun run admin:recover --user-id <lokale-ID>` aus. Halte den Link geheim. Öffne ihn und melde dich innerhalb von fünf Minuten beim aktiven Anbieter an. Der Link gilt einmal und nur für einen bestehenden Systemadmin. Bei einem Ausfall musst du zuerst eine funktionierende OIDC-Anmeldung herstellen. Das [Protokoll](#verwaltung) erfasst Ausgabe und Einlösung.

### Verwaltung

Für die Verwaltung brauchst du eine OIDC-Anmeldung und eine lokale Rolle mit den passenden Aktionen. Die Navigation zeigt die Bereiche, die du öffnen darfst. Wer über [d.velop](integration/dvelop.md) kommt, kann sich im Benutzermenü mit dem Organisationskonto anmelden. Eine reine d.velop-Sitzung erlaubt höchstens die Nutzung freigegebener Vorlagen, auch wenn das verknüpfte Konto in NeoReport die Rolle `admin` hat.

- **Berechtigungen → Rollen** zeigt die Aktionen pro Rolle. Systemadmins können eigene Rollen anlegen und einem Organisationskonto mehrere Rollen zuweisen. Wer Gruppen verwaltet und das Protokoll lesen soll, erhält beispielsweise `group-manager` und eine eigene Rolle mit „Protokoll lesen“. Die Rechte addieren sich. `repo-admin` verwaltet Git-Quellen und Freigaben. Keine dieser Rollen schaltet eine Vorlage frei.
- Nur Systemadmins (`admin`) dürfen Rollen und die Anmeldepflicht verwalten. Systemrollen sind fest. Bei einer verwendeten Rolle zeigt die Auswahl der Ersatzrolle, welche Rechte jede Person gewinnt oder verliert. Erst die Bestätigung ersetzt die Zuweisungen und löscht die Rolle. Bei einem veralteten Stand musst du die Vorschau erneut prüfen. Mindestens ein Systemadmin mit Konto beim konfigurierten OIDC-Provider muss erhalten bleiben.
- Unter **Berechtigungen → Benutzer** können Systemadmins eine [d.velop-Identität einem anderen Konto zuordnen](integration/dvelop.md#dvelop-und-organisationskonto-verknüpfen). Rollen, Gruppen und Dokumenthistorie bleiben beim jeweiligen Konto.
- **Berechtigungen → Gruppen** legt je d.velop-Verbindung fest, ob zusätzlich eine OIDC-Anmeldung erforderlich ist. Bei gesetztem `DVELOP_REQUIRE_OIDC` zeigt die UI den festen Wert an. Eine lokale Gruppe kann alle angemeldeten Benutzer dieser Verbindung oder bestimmte d.velop-Gruppen einschließen. Das gilt nur für `use` während der Sitzung. Die [d.velop-Integration](integration/dvelop.md) beschreibt die Voraussetzungen.
- **Vorlagen** zeigen den geladenen Git-Stand. Ein manueller Sync nutzt denselben Git-Klon wie der Push-Webhook. Im d.velop-Betrieb kann die Administration die Zuordnungen eines Repositorys prüfen.
- **Aufträge** zeigen den Fortschritt aller Serienbrief-Batches. Der Abbruch stoppt wartende Vorgänge. Bereits übernommene Vorgänge können abschließen. Die Empfängerdateien bleiben über die bestehenden Eigentümer-Endpunkte geschützt.
- **Protokoll** speichert Zeitpunkt, Akteur-ID, Aktion, Kanal, Ergebnis und technische Objekt-ID in PostgreSQL. Klappe eine Vorlagenentscheidung auf, um Aktion, Pfad, Commit und die gültige Regel zu sehen. Bei erteiltem Zugriff siehst du die Gruppen und ihre Quellen. Beim Laden einer Liste fasst NeoReport die Prüfungen pro Repository und Regel zusammen. Der CSV-Export enthält diese Angaben ebenfalls. `AUDIT_RETENTION_DAYS=0` bewahrt Einträge dauerhaft auf. Ein positiver Wert aktiviert die Löschung älterer Einträge beim Start und stündlich im Betrieb.
- **Zugänge** verwalten API-Schlüssel und MCP-Freigaben. Fachverfahren senden den Schlüssel im Header `X-API-Key`. Er kann eigene PDF-Renders und je nach Scope eigene Download-Batches erstellen und abrufen. Better Auth speichert den Hash. Die Oberfläche zeigt den Schlüssel einmal bei der Erstellung an. MCP-Clients benötigen den OAuth-Scope `templates:edit` im Token und in der Einwilligung. Sie können nur in den für den Benutzer mit `edit` freigegebenen Pfaden arbeiten. MCP-Freigaben lassen sich je Konto und Client widerrufen.

## 2. Vorlagenpflege & Nutzung

- **Git** enthält Vorlagen (`main.typ`, `schema.json`), Ordnerfreigaben, Pakete und Fonts. Jedes Repository hat einen eigenen Stand.
- **Vorlagen-ID:** NeoReport findet Vorlagen rekursiv unter `templates/`. Jede Vorlage muss in `schema.json` eine eindeutige, stabile `x-template-id` angeben. Eine `$id` ist optional, darf in einem Repository aber nur einmal vorkommen. [ADR 0010](decisions/0010-vorlagen-id-unabhaengig-vom-ordner.md)
- **Prüfung in NeoReport**
  1. Bearbeite den Arbeitsvertrag im persönlichen MCP-Branch des Repositorys `hr`. `commit_project_branch` liefert die Commit-ID. Auch mit `push: true` bleibt die Änderung ein Entwurf. Erst `submit_project_branch` mit `templateRepoId`, `branch` und `commitSha` reicht den gespeicherten Stand ein. Die Arbeitskopie muss unverändert sein.
  2. Unter **Prüfung** sieht eine zweite Person mit `publish` die betroffenen Pfade und bei verschobenen Vorlagen die bisherigen und künftigen Gruppenrechte. Bei einer Löschung siehst du die bisherigen Rechte, eine Vorschau gibt es dann nicht. Die Vorschau erzeugt das PDF aus dem eingereichten Commit mit `example.json`. Fehlen erforderliche Beispieldaten, kann die Vorschau scheitern.
  3. **Veröffentlichen** prüft für alle betroffenen Pfade erneut `edit` für den Autor und `publish` für die zweite Person. Bei einer Verschiebung zählen alter und neuer Pfad. Hat sich der Zielbranch geändert, verwirf die Einreichung und reiche die Änderungen auf aktueller Basis erneut ein.
- Schütze **Zielbranch und Review-Branches** (`neoreport/reviews/*`) vor direkten Schreibzugriffen. Die Prüfung verwendet das Quell-Repository. Ein separates `pushUrl` gilt für persönliche Branches. Den Namen `mcp/vertrag` speichert NeoReport auf dem Git-Server als `mcp/<SHA-256 der lokalen Benutzer-ID>/vertrag`. So können zwei Personen unabhängig denselben Namen verwenden. Technisches Review und CI auf dem Git-Host bleiben möglich. Die Prüfung kommt ohne anbieterspezifische API aus. Änderungen an `access.json` laufen separat über die [Freigaben](#vorlagenquellen).
- **Textbausteine für Fachabteilungen:** Wahlweise Typst oder Markdown (gerendert via `cmarker`, nie `eval()`), nutzbar ohne Typst-Kenntnisse.
- **KI-Agents (MCP):** Entwickler arbeiten direkt im Repo, alle anderen per MCP-Server (z. B. Claude Code, Cursor) auf eigenen Projekt-Branches — inkl. 1:1-Migration von Altlasten nach Typst und Vorschau über die Typst-CLI.
- **Headless API & Web-UI:** `POST /api/v1/render` erzeugt aus `templateRepoId`, `templateId` und dem JSON-Payload ein PDF/A-3b. Das Frontend generiert Eingabemasken automatisch aus `schema.json` und startet leer, per API/Link vorausgefüllt oder per Drag & Drop eines bestehenden PDF/A-3.
- **Entwurf im Browser:** Das Formular merkt sich Eingaben im `sessionStorage` des Tabs. Sie überstehen eine abgelaufene Sitzung und das Neuladen. NeoReport löscht den Entwurf, sobald das PDF erzeugt oder abgelegt ist, die Person sich abmeldet oder im selben Tab ein anderes Konto angemeldet ist. Der Browser löscht ihn beim Schließen des Tabs. Ändern sich inzwischen das Formular der Vorlage oder die Daten im DMS, gilt der neue Stand und der Entwurf entfällt.

## 3. Rendering, Fonts & PDF/A-3-Envelope

Zwei fertige Compiler:

- **Live-Vorschau (Browser):** `typst.ts` (WASM) erzeugt das PDF im Browser. EmbedPDF zeigt Seiten und Lesezeichen an. Die Textsuche liefert die Positionen der Formularwerte für die anklickbaren Markierungen. Fehlende Pflichtangaben ergänzt die Vorschau aus `example.json`. Der Compiler lädt Repo-Dateien bei Bedarf über `GET /api/v1/repo/{templateRepoId}/{templateId}/{path}` und `@preview`-Packages. Liegen sie im Repo unter `packages/preview/<name>/<version>/`, läuft die Vorschau ohne Internet, sonst kommen sie von packages.typst.org.
- **Finalisierung (Server):** Offizielle `typst`-CLI erzeugt PDF/A-3b (`--pdf-standard a-3b`, ~60 ms, ein Prozess pro Render via `Bun.$`), immer mit `--ignore-system-fonts --ignore-embedded-fonts --font-path <repo>/fonts`
- **Versions-Pinning:** CLI und `typst.ts` laufen auf derselben fixierten Version (aktuell Typst 0.14.2 + typst.ts 0.7.0; 0.15 erst mit stabilem typst.ts 0.8) für byte-identische Seiteninhalte. Upgrade erst, wenn die CI alle aktuellen Templates mit alter und neuer Version ohne Layout-Drift kompiliert
- **Fonts:** Immer aus `fonts/` im Repo — lokal in VS Code (Tinymist `fontPaths`), im Browser über einen Font-Endpunkt hinter Login (`GET /api/v1/fonts` listet, `GET /api/v1/repo/fonts/…` liefert). Verbietet die Font-Lizenz die Browser-Auslieferung, rendert der Server die Vorschau per CLI (`--format svg`; nur Glyphen-Umrisse, keine Font-Dateien).

### Eingebettete PDF/A-3b-Datenschicht (ISO 19005-3)

Ein Wrapper des Servers bindet `main.typ` aus dem ermittelten Vorlagenordner per `include` ein und hängt beim Kompilieren per `pdf.attach` an (`AFRelationship`-Referenz: `ZUGFeRD/mustangproject`). Vorlagen lesen das Payload aus `sys.inputs.payload` ([ADR 0007](decisions/0007-envelope-per-wrapper.md), [Demo-Repo](https://github.com/dasultras/NeoReport-Vorlagen)). Per `pdf-lib` (`extractEnvelope()`) in Browser, Server und DMS-Adapter verlustfrei auslesbar:

| Datei           | `AFRelationship` | Inhalt                                                                                   |
| :-------------- | :--------------- | :--------------------------------------------------------------------------------------- |
| `payload.json`  | `/Data`          | Strukturierte Geschäftsdaten (ohne `x-internal`-Felder, da das PDF auch an Externe geht) |
| `schema.json`   | `/Supplement`    | Validierungsschema inkl. Schema-Version (konform für `veraPDF` Profil `3b`)              |
| `manifest.json` | `/Source`        | `templateRepoId`, `templateId`, Git-Commit-SHA, Typst-Version & Metadaten                |

### Round-Trip-Regeln

- Verlustfreie Wiederherstellung in die Formular-UI ohne OCR oder Text-Scraping; das Payload wird immer in die **aktuelle** Template-Version geladen, das alte PDF bleibt unverändert im Archiv
- Commit-SHA und Typst-Version im Manifest dienen nur der Nachvollziehbarkeit — historische Template-Stände werden nie neu kompiliert
- Kompatible Schema-Änderungen (neue optionale Felder) brauchen keine Migration; inkompatible migrieren beim Import deklarativ: `x-renamed-from` am neuen Feld übernimmt den Wert des alten Namens (alte Namen nie wiederverwenden), `default` füllt neue Pflichtfelder, Felder ohne Gegenstück im aktuellen Schema entfallen und die Import-Seite listet sie auf. Code-Migrationen nur bei echtem Bedarf
- Felder mit `x-internal` dürfen nicht `required` sein, da sie im eingebetteten Payload fehlen
- `x-internal` ist nur in `properties`, in `items` mit einem gemeinsamen Schema und in darüber eingebundenen `$ref`-Zielen erlaubt. In Bedingungen (`allOf`, `then`, `dependencies` usw.) lehnt NeoReport die Vorlage ab, weil das Feld sonst im PDF stünde
- Eingelesene PDFs gelten als Fremdeingabe: Payload mit demselben Validator wie im Formular (`customizeValidator()`, draft-07) gegen das Schema prüfen, `templateRepoId` und `templateId` gegen den freigegebenen Katalog prüfen, Index-Werte nie ungeprüft übernehmen

## 4. DMS-Integration

Die [DMS-Routen](../apps/api/src/dms.ts) nutzen für Alfresco und Paperless-ngx den gemeinsamen Vertrag [`DmsAdapter`](../packages/shared/src/dms.ts). d.velop hat eigene Routen. Batch prüft die `renderId` weiterhin selbst.

`DmsContext` enthält die Objekt-ID und die Properties. Optional liefert der Adapter Name, Ordnertyp, Schreibrecht, Version, Link und die Vorlage des Dokuments. Bei einer Datei (`isFolder: false`) prüft die API die Vorlage und liest das Payload aus der passenden PDF-Version. Nur interne Felder übernimmt sie aus den Properties. Bei Ordnern und einfachem Prefill ohne Dateikontext liest sie die zugeordneten Felder direkt aus den Properties.

`DmsStoreRequest` enthält neben dem PDF und den zugeordneten Properties auch `templateRepoId`, `templateId` und das Schema. Bei einem Retry nach Erfolg legt die API nichts neu an und antwortet mit der ursprünglich gespeicherten Version. Link und Dateiname liefert der Adapter über `getReceipt`. Alfresco fragt dafür das Dokument ab. Fehlt es, antwortet die API mit HTTP 404. Paperless braucht keine Abfrage, deshalb gelingt der Retry auch bei einem Ausfall.

- Strategie und Zielsysteme siehe [DMS-Integrationen](integration/README.md)
- Konkrete Adapter: [d.velop documents](integration/dvelop.md), [Alfresco Community](integration/alfresco.md) und [Paperless-ngx](integration/paperless.md)

## 5. Tech-Stack

| Schicht            | Tool & Repo (Lizenz)                                                                                                      | Zweck                                                                                                     |
| :----------------- | :------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------- |
| Monorepo           | **Bun Workspaces** (MIT)                                                                                                  | Einheitlicher TS-Workspace (API, UI, Adapter) ohne Build-Overhead                                         |
| Runtime & Git      | **Bun** (`oven-sh/bun`, MIT) + `git`-CLI (`Bun.$`)                                                                        | TS-Runtime, Typst-CLI-Aufruf, lokale Git-Klone                                                            |
| Template-SSOT      | **Git** (GitHub / GitLab / Gitea)                                                                                         | Repo pro Kunde für Templates, Schemas, Bausteine, Design, Fonts                                           |
| API & OpenAPI      | **Hono** (`honojs/hono`, MIT) + `@hono/zod-openapi` + `hono/client`                                                       | HTTP-API inkl. automatischer OpenAPI-3.1-Spec                                                             |
| Validierung        | **Zod** (`colinhacks/zod`, MIT) + **`@rjsf/validator-ajv8`** (MIT)                                                        | Zod für API/OpenAPI; `customizeValidator()` (draft-07) für Payloads; striktes Ajv in CI für `schema.json` |
| Code-Checks        | **Bun** (`bun check`, `bun fmt`, `bun lint`)                                                                              | Typecheck, Formatierung, Linting                                                                          |
| API-Portal         | **Scalar** (`scalar/scalar`, MIT)                                                                                         | Interaktive OpenAPI-Doku & Test-Client                                                                    |
| AI-Zugang          | **MCP-Server** (Hono + Better Auth MCP-Plugin, MIT)                                                                       | Agent-Pflege & Migration auf Projekt-Branches                                                             |
| Auth & RBAC        | **Better Auth** (`better-auth/better-auth`, MIT)                                                                          | `organization` (Abteilungen), RBAC, SSO (OIDC/SAML), MCP-OAuth                                            |
| ORM                | **Drizzle ORM** (`drizzle-team/drizzle-orm`, `drizzle-zod`, Apache-2.0)                                                   | Typsicherer SQL-Layer inkl. Better-Auth-Adapter                                                           |
| Datenbank          | **PostgreSQL** (PostgreSQL)                                                                                               | Auth, Audit-Logs, Job-Queue                                                                               |
| Job-Queue          | **pg-boss** (`timgit/pg-boss`, MIT)                                                                                       | Retries, Backoff, Dead-Letter für Massen-Renders & DMS-Webhooks                                           |
| Events (optional)  | **RabbitMQ** (`rabbitmq/rabbitmq-server`, MPL-2.0) + `rabbitmq-client` (`cody-greene/node-rabbitmq-client`, MIT)          | Publish-Subscribe für externe Systeme über AMQP 0-9-1                                                     |
| Nutzungs-UI        | **Vite** + **React** + **RJSF** (`rjsf-team/react-jsonschema-form`) + **Tailwind CSS** + **shadcn/ui** (MIT / Apache-2.0) | Auto-Formulare aus `schema.json` + PDF/A-3-Dropzone                                                       |
| Markdown           | **cmarker** (`SabrinaJewson/cmarker.typ`, MIT)                                                                            | Markdown-Textbausteine & Freitext-Felder in Typst                                                         |
| Rendering (Server) | **Typst-CLI** (`typst/typst`, Apache-2.0)                                                                                 | PDF/A-3b-Erzeugung, Version fixiert                                                                       |
| Vorschau (Browser) | **typst.ts** und **EmbedPDF** (beide Apache-2.0)                                                                          | PDF-Vorschau im Browser, Typst-Version an CLI fixiert                                                     |
| PDF-Extraktion     | **pdf-lib** (`Hopding/pdf-lib`, MIT)                                                                                      | `extractEnvelope()` in TS (Browser, Server, Adapter)                                                      |
| PDF/A-3-QS         | **veraPDF** (`veraPDF/veraPDF-library`, GPLv3+ / MPLv2+)                                                                  | CI-Konformitätsprüfung vor Merge auf `main`                                                               |

**Optionale Upgrades (erst bei Bedarf):**

- **Temporal** (`temporalio/temporal`, MIT): ersetzt `pg-boss` bei mehrtägigen Human-in-the-Loop-Freigaben oder komplexen Saga-Workflows über instabile DMS-Schnittstellen.
- **OpenFGA** (`openfga/openfga`, Apache-2.0): ergänzt Better Auth für feingranulare ReBAC-Rechte auf Klausel- oder Einzeldokument-Ebene.
- **JSON Forms** (`eclipsesource/jsonforms`, MIT): Alternative zu RJSF bei komplexen Multi-Tab- oder bedingten Layout-Masken per separatem UI-Schema.
- **typst.ts Node-Compiler** (`@myriaddreamin/typst-ts-node-compiler`, Apache-2.0): ersetzt den CLI-Prozess pro Render bei hoher Server-Last.
- **Eigener Rust/WASM-Core** (`typst-as-lib` + `lopdf`): nur falls der Browser offline ein echtes PDF/A-3b erzeugen muss (im Spike gebaut und von `veraPDF` bestätigt).

Marktvergleich mit Open-Source-Alternativen: [docs/marktanalyse.md](docs/marktanalyse.md).

## 6. Offene Punkte

- **Nachbearbeitung im fertigen Dokument:** Omnidocs-Nutzer ändern fertige Word-Dokumente frei — mit 2–3 Pilotkunden validieren, ob Formular + Markdown-Freitextfelder reichen.
- **Barrierefreiheit:** Früh klären, ob PDF/UA bzw. PDF/A-3a nötig ist (öffentliche Hand) — Templates müssen dafür als Tagged PDF aufgebaut sein.
- **Font-Lizenzen:** Pro Kunde prüfen, ob Corporate-Fonts an den Browser ausgeliefert werden dürfen (sonst `--format svg`-Fallback).
- **d.velop Cloud:** Eine Instanz pro Kunde vs. mandantenfähiges Cloud-App-Modell mit d.velop klären; bis dahin On-Prem.
