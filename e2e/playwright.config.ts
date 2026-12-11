import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { paperlessUrl } from "./paperless";

const baseURL = "http://127.0.0.1:3000";
const templateRepo = join(tmpdir(), "neoreport-e2e-templates");
export const webhookSecret = "e2e-webhook-secret";
export const pdfStorageDir = join(tmpdir(), "neoreport-e2e-pdfs");

export default defineConfig({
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
  webServer: {
    command: [
      "PAPERLESS_TOKEN=$(bun e2e/paperless.ts) && export PAPERLESS_TOKEN",
      "bun run --cwd apps/web build",
      `bun e2e/templates.ts ${templateRepo}`,
      "bun --no-env-file apps/api/src/index.ts",
    ].join(" && "),
    cwd: "..",
    url: `${baseURL}/health`,
    env: {
      BETTER_AUTH_URL: baseURL,
      GIT_WEBHOOK_SECRET: webhookSecret,
      GIT_REPO_URL: `file://${templateRepo}`,
      DMS_ADAPTER: "paperless",
      PAPERLESS_URL: paperlessUrl,
      PDF_STORAGE_DIR: pdfStorageDir,
    },
  },
});
