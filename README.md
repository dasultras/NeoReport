<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/neoreport-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/neoreport-logo.svg" />
    <img src="docs/brand/neoreport-logo.svg" alt="NeoReport" width="260" />
  </picture><br />
  <strong>Git-basiertes Template Management auf Basis von Typst und PDF/A-3b.</strong>
</p>

## Entwicklung

Voraussetzungen: Bun ≥ 1.4.4, Node.js ≥ 26 (Playwright), Docker, git und [Typst 0.14.2](https://github.com/typst/typst/releases/tag/v0.14.2).

```sh
bun install
bun run dev
```

`bun run dev` startet PostgreSQL, Dev-OIDC und Paperless-ngx aus `compose.dev.yml`, danach API (`http://localhost:3000`) und Web-App (`http://localhost:5173`). Die Anmeldung per Single Sign-on meldet dich als **Alice** an. Die API-Doku liegt unter `/api/docs`.

Mit `DMS_ADAPTER=paperless` legt NeoReport PDFs im lokalen Paperless-ngx (`http://localhost:8000`, Login `neoreport`/`neoreport`) ab und füllt Formulare per `/vorlagen/<id>?dmsObjectId=<Dokument-ID>` aus Paperless vor. Welche Felder übertragen werden, legt `x-dms-property` im `schema.json` der Vorlage fest; `.env.example` beschreibt die Variablen.

Die API klont beim Start die Vorlagen aus `GIT_REPO_URL`, standardmäßig das Demo-Repo [NeoReport-Vorlagen](https://github.com/dasultras/NeoReport-Vorlagen). Für eigene Änderungen an Vorlagen zeigt `GIT_REPO_URL` auf einen lokalen Klon. Die API rendert nur committete Stände. Mit `GIT_WEBHOOK_SECRET` lädt ein Push-Webhook auf `/api/webhooks/git` die Vorlagen ohne Neustart nach.

| Befehl             | Zweck                                                     |
| ------------------ | --------------------------------------------------------- |
| `bun run dev`      | startet `compose.dev.yml` und Web-Apps                    |
| `bun run check`    | Bun Typecheck, Oxlint ohne Warnungen, Bun Formatter       |
| `bun run fix`      | Lint- und Format-Fixes                                    |
| `bun run test`     | Unit-Tests; der Render-Test prüft mit veraPDF in Docker   |
| `bun run test:e2e` | Playwright-E2E; braucht die Dienste aus `compose.dev.yml` |
| `bun run build`    | Produktions-Build der Web-App                             |

## Betrieb

`compose.yml` startet das Image aus der GitHub Container Registry mit PostgreSQL. `bun run init-env` erzeugt die `.env` aus `.env.example`, setzt zufällige Secrets und fragt fehlende Werte ab.

## Lizenz

[AGPL-3.0-or-later](LICENSE)
