import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { paperlessUrl } from "./paperless";

const port = Number(process.env.E2E_PORT ?? 3000);
const baseURL = `http://127.0.0.1:${port}`;
export const dvelopUrl = `http://127.0.0.1:${port + 1}`;
export const fakeDvelopUrl = `http://127.0.0.1:${port + 2}`;
export const dvelopAppPath = "/berichte";
const templateRepo = join(tmpdir(), "neoreport-e2e-templates");
const dvelopTmp = join(tmpdir(), "neoreport-e2e-dvelop");
export const webhookSecret = "e2e-webhook-secret";
export const pdfStorageDir = join(tmpdir(), "neoreport-e2e-pdfs");

const paperless = process.env.E2E_DMS !== "none";
const dvelop = process.env.E2E_DVELOP !== "0";
const events = process.env.E2E_EVENTS !== "0";
const prebuilt = process.env.E2E_PREBUILT === "1";

export default defineConfig({
  globalSetup: "./setup.ts",
  testMatch: "*.e2e.ts",
  testIgnore: [...(paperless ? [] : ["dms-paperless.e2e.ts"]), ...(events ? [] : ["camel.e2e.ts", "events.e2e.ts"])],
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : undefined,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // WHY: every form starts the PDF viewer and the Typst compiler, so flows with several forms outlast the default 30 s when browsers share few cores
  timeout: 60_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    video: process.env.CAPTURE_PR_MEDIA === "1" ? "on" : "off",
  },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: [
    {
      command: [
        ...(paperless ? ["PAPERLESS_TOKEN=$(bun e2e/paperless.ts) && export PAPERLESS_TOKEN"] : []),
        ...(prebuilt ? [] : ["bun run --cwd apps/web build", `bun e2e/templates.ts ${templateRepo}`]),
        "bun --no-env-file apps/api/src/index.ts",
      ].join(" && "),
      cwd: "..",
      url: `${baseURL}/health`,
      env: {
        PORT: String(port),
        BETTER_AUTH_URL: baseURL,
        TEMPLATE_REPOSITORIES: JSON.stringify([
          { id: "demo", name: "Demo", url: `file://${templateRepo}`, webhookSecret },
        ]),
        // WHY: drafts.e2e.ts tests DMS-offline behavior even on shards without a live Paperless container
        DMS_ADAPTER: "paperless",
        ...(paperless
          ? { PAPERLESS_URL: paperlessUrl }
          : { PAPERLESS_URL: "http://127.0.0.1:1", PAPERLESS_TOKEN: "unused" }),
        PDF_STORAGE_DIR: pdfStorageDir,
      },
    },
    ...(dvelop
      ? [
          {
            command: "bun packages/adapter-dvelop/src/fake-dvelop.ts",
            cwd: "..",
            url: `${fakeDvelopUrl}/identityprovider/validate`,
            env: {
              FAKE_DVELOP_PORT: String(port + 2),
              FAKE_DVELOP_APP_PATH: dvelopAppPath,
              FAKE_DVELOP_APP_URL: dvelopUrl,
            },
          },
          {
            command: `mkdir -p ${dvelopTmp} && exec bun --no-env-file e2e/dvelop-server.ts`,
            cwd: "..",
            url: `${dvelopUrl}/health`,
            gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5000 },
            env: {
              TMPDIR: dvelopTmp,
              PORT: String(port + 1),
              BETTER_AUTH_URL: fakeDvelopUrl,
              TEMPLATE_REPOSITORIES: JSON.stringify([{ id: "demo", name: "Demo", url: `file://${templateRepo}` }]),
              DMS_ADAPTER: "dvelop",
              DVELOP_BASE_URL: fakeDvelopUrl,
              DVELOP_APP_PATH: dvelopAppPath,
              PDF_STORAGE_DIR: join(dvelopTmp, "pdfs"),
              ...(events ? { RABBITMQ_URL: "amqp://guest:guest@127.0.0.1:5672" } : {}),
            },
          },
        ]
      : []),
  ],
});
