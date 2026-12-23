# AGENTS.md

Bun monorepo, early development: breaking changes allowed. Architecture and stack: `docs/APP.md`, UI: `docs/DESIGN.md`.

- `apps/api`: Hono + `@hono/zod-openapi` (spec `/api/openapi.json`, Scalar `/api/docs`), Better Auth under `/api/auth/*` (OIDC), pg-boss; every `/api/v1/*` route requires a session; serves the built web app in production
- `apps/web`: Vite, React 19, Tailwind CSS v4, shadcn/ui; `hono/client` typed against `@neoreport/api`'s `App`
- `packages/shared`: env validation, Drizzle + PostgreSQL

## Code

- Ship the smallest complete change. Reuse existing code and patterns.
- Delete the legacy and dead code you replace. No legacy compat shims.
- No abstractions, wrappers, options, or flexibility the task does not need.
- No drive-by refactors or reformatting. No new dependencies without approval.
- Comment only the non-obvious why, never what the code does.
- English for code, comments, `AGENTS.md`, and README. German for prose docs, PR bodies, and chat.
- Record architecture decisions, and only those, as MADRs in `docs/decisions/` (see its README).

## Boundaries

- Never read or edit `.env*` (except `.env.example`), dependencies, build output, or generated files. Let Bun update `bun.lock`.
- New env vars go through `packages/shared/src/env.ts` and `.env.example`.

## Commands

- `bun run dev`: PostgreSQL (`5432`), Dev-OIDC (`9090`) and Paperless-ngx (`8000`) via Docker, API (`3000`), web (`5173`, proxies `/api`). `bun run dev:apps`: apps only.
- Schema changes: `bun run db:generate`; the API applies migrations on start, `bun run db:migrate` without it.
- Iterate with `bun test <path>`. Run `bun run verify` and `bun run test` before pushing. The root verify runs `bun check` across workspaces and E2E, `bun lint`, and `bun fmt --check`. The standalone Xential tooling runs `bun check` from `scripts/xential`.
- The API clones the repositories from `TEMPLATE_REPOSITORIES` and the admin UI on start and renders with the Typst CLI, so git, Typst 0.14.2 and `pdftotext` (poppler-utils, page text in MCP previews) must be on `PATH`. `apps/api/src/templates.test.ts` also needs Docker for veraPDF, `apps/api/src/dvelop.test.ts` PostgreSQL from `compose.dev.yml` to create a throwaway database.
- `bun run test:e2e` builds the web app and needs `docker compose -f compose.dev.yml --profile events up -d --wait` (adds RabbitMQ on `5672`, UI `15672`).

## PRs

- One PR per cohesive feature or fix. Merges are squash-only with linear history, so avoid stacked PRs; split only truly independent changes.
- Keep unfinished work unreachable through navigation.
- Conventional Commits for commits and PR titles; the PR title becomes the squash commit subject.
- Follow `.github/pull_request_template.md` for the PR body.
- Capture screenshots and videos only from E2E or dev fixtures, never from a checkout with real customer templates or data. In E2E specs, call `capturePrMedia(page, "kebab-case-name")` from `e2e/pr-media.ts`, run `CAPTURE_PR_MEDIA=1 bun run test:e2e`, and attach `test-results/*/pr-media-*.png` plus the sibling `video.webm` with `gh pr create|edit --attach <file>` (gh ≥ 2.99).
- Required checks: `verify` (check, test, build), `docker`, `e2e`. `pr-title` lints the title.
