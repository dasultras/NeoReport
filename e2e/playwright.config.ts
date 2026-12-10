import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3000";
export const webhookSecret = "e2e-webhook-secret";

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
    command: "bun run --cwd apps/web build && bun --no-env-file apps/api/src/index.ts",
    cwd: "..",
    url: `${baseURL}/health`,
    env: { BETTER_AUTH_URL: baseURL, GIT_WEBHOOK_SECRET: webhookSecret },
  },
});
