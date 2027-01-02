<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/neoreport-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/neoreport-logo.svg" />
    <img src="docs/brand/neoreport-logo.svg" alt="NeoReport" width="260" />
  </picture><br />
  <strong>Git-basiertes Template Management auf Basis von Typst und PDF/A-3b.</strong>
</p>

## Entwicklung

Voraussetzungen: Bun ≥ 1.5.0, Node.js ≥ 26 (Playwright), Docker, git und [Typst 0.14.2](https://github.com/typst/typst/releases/tag/v0.14.2).

```sh
bun install
bun run dev
```

`bun run dev` starts PostgreSQL, Dev-OIDC and Paperless-ngx from `compose.dev.yml`, then the [API](http://localhost:3000/api/docs) and [web app](http://localhost:5173). Sign in with SSO as **Alice** to open the administration and try four templates.

The first start clones the public demo templates at the commit pinned in [`test-source.ts`](apps/api/src/test-source.ts) and creates two local Git repositories under `data/dev/`. Alice belongs to **Büro** manually and to **Personalabteilung** through the OIDC group `HR-DE`. The latter grants access to the sample **Arbeitsvertrag**. The demo uses a separate database named `neoreport_dev`. Restarting preserves changes to the repositories, roles and group memberships.

Setting `DATABASE_URL`, an OIDC provider setting or `TEMPLATE_REPOSITORIES` (even `[]`) skips the demo and uses the configured database. The start then names the variables that are set. A `.env` from `bun run init-env` has the same effect, because it is only for running NeoReport with `compose.yml`. The production entry point never seeds demo data.

Mit `DMS_ADAPTER=paperless` legt NeoReport PDFs im lokalen Paperless-ngx (`http://localhost:8000`, Login `neoreport`/`neoreport`) ab und füllt Formulare per `/vorlagen/<templateRepoId>/<templateId>?dmsObjectId=<Dokument-ID>` aus Paperless vor. Welche Felder übertragen werden, legt `x-dms-property` im `schema.json` der Vorlage fest; `.env.example` beschreibt die Variablen.

Add HTTPS repositories in **Verwaltung → Vorlagen & Repositories** or provision them with `TEMPLATE_REPOSITORIES` in [the environment](.env.example). Provisioned IDs are read-only in the UI. The template picker stays empty until a local group has a matching `use` grant in Git. See [setup and access](docs/APP.md#vorlagenquellen).

| Befehl             | Zweck                                                     |
| ------------------ | --------------------------------------------------------- |
| `bun run dev`      | startet `compose.dev.yml` und Web-Apps                    |
| `bun run verify`   | `bun check`, `bun lint` ohne Warnungen, `bun fmt --check` |
| `bun run fix`      | Lint- und Format-Fixes                                    |
| `bun run test`     | Unit-Tests; der Render-Test prüft mit veraPDF in Docker   |
| `bun run test:e2e` | Playwright-E2E; `compose.dev.yml` mit Profil `events`     |
| `bun run build`    | Produktions-Build der Web-App                             |

## Rechnungsimport mit Apache Camel

An optional [Apache Camel](https://camel.apache.org/) process in `camel/` turns CSV, JSON and XRechnung files into batches of the `rechnung` template and stores the finished PDFs that NeoReport announces through RabbitMQ. Camel brings the adapters for files, HTTP and AMQP and keeps the routes in YAML, which the visual editor [Kaoto](https://kaoto.io/) opens. It runs next to NeoReport instead of a central ESB ([ADR 0016](docs/decisions/0016-rechnungsimport-mit-camel.md)).

1. Start NeoReport with RabbitMQ:

   ```sh
   COMPOSE_PROFILES=events RABBITMQ_URL=amqp://guest:guest@127.0.0.1:5672 bun run dev
   ```

2. Create an API key in **Verwaltung → Zugänge** that may **Dokumente erzeugen und Download-Aufträge starten** (scope `batch`).
3. Start the import and the event consumers in a second terminal:

   ```sh
   NEOREPORT_API_KEY=<key> docker compose -f compose.dev.yml up camel
   ```

The commands are for a POSIX shell, on Windows for example Git Bash. The container shares the network of the host, because the API only listens on `127.0.0.1`. Linux supports this directly. Docker Desktop on macOS and Windows needs version 4.34 or later, a signed-in account and **Settings → Resources → Network → Enable host networking** turned on once.

The first start downloads the Camel components, later ones work offline. [`application.properties`](camel/application.properties) lists the settings.

Drop CSV and XML files into `camel/data/inbox/`, for example from `camel/samples/`, and send JSON with `POST http://127.0.0.1:18080/rechnungen`. Accepted files move to `inbox/done/`, rejected ones to `inbox/failed/` next to an `.error.txt` with the reason. The webhook answers with the status of NeoReport. If NeoReport is unreachable or still starting, the file import retries for 30 seconds. Finished PDFs arrive in `camel/data/outbox/`. Camel skips content it has already accepted. To import the samples again, stop it and empty `camel/data/`.

The invoice template always prints the account of its own company. The import therefore only accepts XRechnung invoices to the IBAN in `import.iban`, of type 380, in EUR, with a due date and the standard VAT category. It rejects what the PDF would show wrong, such as a different total or payment reference, reverse charge, structured Skonto, direct debits, allowances, charges, prepayments, rounding amounts and periods of single lines. Document notes and payment terms are printed as text.

[`docs/asyncapi.yaml`](docs/asyncapi.yaml) describes the events with their exchange, routing keys and fields. Messages that are not a render event end up in the queue `neoreport.invalid`.

## Betrieb

`compose.yml` startet das Image aus der GitHub Container Registry mit PostgreSQL. `bun run init-env` erzeugt die `.env` aus `.env.example`, setzt zufällige Secrets und fragt die öffentliche Adresse (`BETTER_AUTH_URL`) sowie Issuer, Client-ID und Secret deines OIDC-Anbieters ab. Das Secret kannst du mit Enter überspringen.

On start, NeoReport names wrong settings in one line and lists the active features. Empty values count as not set. Once the app is healthy, run `docker compose exec app bun run admin:setup`. Open the private link within five minutes, sign in through OIDC and confirm the account. For automated setup, set `OIDC_ISSUER` and `BOOTSTRAP_ADMIN_SUBJECT` instead. See [first administrator](docs/APP.md#erster-admin).

## Lizenz

[AGPL-3.0-or-later](LICENSE)
