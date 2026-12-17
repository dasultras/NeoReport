import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { fakeGroups } from "../packages/adapter-dvelop/src/fake-dvelop";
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

export default defineConfig({
  globalSetup: "./setup.ts",
  testMatch: "*.e2e.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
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
        "PAPERLESS_TOKEN=$(bun e2e/paperless.ts) && export PAPERLESS_TOKEN",
        "bun run --cwd apps/web build",
        `bun e2e/templates.ts ${templateRepo}`,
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
        DMS_ADAPTER: "paperless",
        PAPERLESS_URL: paperlessUrl,
        PDF_STORAGE_DIR: pdfStorageDir,
      },
    },
    {
      command: "bun packages/adapter-dvelop/src/fake-dvelop.ts",
      cwd: "..",
      url: `${fakeDvelopUrl}/identityprovider/validate`,
      env: { FAKE_DVELOP_PORT: String(port + 2), FAKE_DVELOP_APP_PATH: dvelopAppPath, FAKE_DVELOP_APP_URL: dvelopUrl },
    },
    {
      command: `mkdir -p ${dvelopTmp} && exec bun --no-env-file e2e/dvelop-server.ts`,
      cwd: "..",
      url: `${dvelopUrl}/health`,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
      env: {
        TMPDIR: dvelopTmp,
        PORT: String(port + 1),
        BETTER_AUTH_URL: fakeDvelopUrl,
        TEMPLATE_REPOSITORIES: JSON.stringify([{ id: "demo", name: "Demo", url: `file://${templateRepo}` }]),
        DMS_ADAPTER: "dvelop",
        DVELOP_BASE_URL: fakeDvelopUrl,
        DVELOP_APP_PATH: dvelopAppPath,
        DVELOP_ADMIN_GROUPS: fakeGroups.admin,
        DVELOP_USER_GROUPS: fakeGroups.writer,
        DVELOP_READER_GROUPS: fakeGroups.reader,
        PDF_STORAGE_DIR: join(dvelopTmp, "pdfs"),
      },
    },
  ],
});
