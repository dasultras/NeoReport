import { defineConfig } from "@playwright/test";
import e2e from "../e2e/playwright.config";

export default defineConfig({
  ...e2e,
  testDir: "./scripts",
  testMatch: "capture.e2e.ts",
  outputDir: "./out/capture",
  reporter: "list",
  timeout: 240_000,
  retries: 0,
  use: { ...e2e.use, actionTimeout: 10_000, navigationTimeout: 30_000, video: "off", trace: "off" },
});
