import { defineConfig } from "@playwright/test";

const viewport = { width: 1600, height: 900 };

export default defineConfig({
  testMatch: "alfresco.spec.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL: "http://localhost:3050",
    locale: "de-DE",
    viewport,
    video: process.env.CAPTURE_PR_MEDIA === "1" ? { mode: "on", size: viewport } : "off",
    actionTimeout: 20000,
  },
});
