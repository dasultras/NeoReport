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

`bun run dev` starts PostgreSQL, Dev-OIDC, Paperless-ngx and RabbitMQ from `compose.dev.yml`, then the [API](http://localhost:3000/api/docs) and [web app](http://localhost:5173). Sign in with SSO as **Alice** to open the administration and try four templates.

The first start clones the public demo templates and creates two local Git repositories under `data/dev/`. Alice belongs to **Büro** manually and to **Personalabteilung** through the OIDC group `HR-DE`. The latter grants access to the sample **Arbeitsvertrag**. The demo uses a separate database named `neoreport_dev`. Restarting preserves changes to the repositories, roles and group memberships.

Setting `DATABASE_URL`, an OIDC provider setting or `TEMPLATE_REPOSITORIES` (even `[]`) skips the demo and uses the configured database. The production entry point never seeds demo data.

Mit `DMS_ADAPTER=paperless` legt NeoReport PDFs im lokalen Paperless-ngx (`http://localhost:8000`, Login `neoreport`/`neoreport`) ab und füllt Formulare per `/vorlagen/<templateRepoId>/<templateId>?dmsObjectId=<Dokument-ID>` aus Paperless vor. Welche Felder übertragen werden, legt `x-dms-property` im `schema.json` der Vorlage fest; `.env.example` beschreibt die Variablen.

Add HTTPS repositories in **Verwaltung → Vorlagen & Repositories** or provision them with `TEMPLATE_REPOSITORIES` in [the environment](.env.example). Provisioned IDs are read-only in the UI. The template picker stays empty until a local group has a matching `use` grant in Git. See [setup and access](docs/APP.md#vorlagenquellen).

| Befehl             | Zweck                                                     |
| ------------------ | --------------------------------------------------------- |
| `bun run dev`      | startet `compose.dev.yml` und Web-Apps                    |
| `bun run verify`   | `bun check`, `bun lint` ohne Warnungen, `bun fmt --check` |
| `bun run fix`      | Lint- und Format-Fixes                                    |
| `bun run test`     | Unit-Tests; der Render-Test prüft mit veraPDF in Docker   |
| `bun run test:e2e` | Playwright-E2E; braucht die Dienste aus `compose.dev.yml` |
| `bun run build`    | Produktions-Build der Web-App                             |

## Betrieb

`compose.yml` startet das Image aus der GitHub Container Registry mit PostgreSQL. `bun run init-env` erzeugt die `.env` aus `.env.example`, setzt zufällige Secrets und fragt fehlende Werte ab.

Set the public `BETTER_AUTH_URL` and your OIDC provider before starting the stack. Once the app is healthy, run `docker compose exec app bun run admin:setup`. Open the private link within five minutes, sign in through OIDC and confirm the account. For automated setup, set `OIDC_ISSUER` and `BOOTSTRAP_ADMIN_SUBJECT` instead. See [first administrator](docs/APP.md#erster-admin).

## Lizenz

[AGPL-3.0-or-later](LICENSE)
