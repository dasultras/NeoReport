import { randomUUID } from "node:crypto";
import { utimes } from "node:fs/promises";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { createDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";
import { invoice } from "./fixtures";
import { pdfStorageDir } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
}

async function renderInvoice(page: Page) {
  const response = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  return { renderId: response.headers()["x-render-id"]!, pdf: await response.body() };
}

test("serves a generated PDF again to its owner with identical bytes", async ({ page }) => {
  await signIn(page);
  const { renderId, pdf } = await renderInvoice(page);

  const stored = await page.request.get(`/api/v1/renders/${renderId}/pdf`);

  expect(stored.status()).toBe(200);
  expect(stored.headers()).toMatchObject({
    "content-type": "application/pdf",
    "content-disposition": "attachment; filename*=UTF-8''rechnung.pdf",
    "cache-control": "private, no-store",
  });
  expect(Buffer.compare(await stored.body(), pdf)).toBe(0);
});

test("denies stored PDFs to signed-out visitors and other users", async ({ page, browser }) => {
  await signIn(page);
  const { renderId } = await renderInvoice(page);

  const visitor = await browser.newPage();
  try {
    expect((await visitor.request.get(`/api/v1/renders/${renderId}/pdf`)).status()).toBe(401);
    await visitor.goto(`/fertig/${renderId}`);
    await expect(visitor).toHaveURL(/\/anmelden\?ziel=/);
  } finally {
    await visitor.close();
  }

  const db = createDatabase(parseEnv(process.env).DATABASE_URL);
  const otherUserId = `e2e-other-${randomUUID()}`;
  await db.$client.query('INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)', [
    otherUserId,
    "Bob Example",
    `${otherUserId}@neoreport.local`,
  ]);
  await db.$client.query('UPDATE "render" SET user_id = $2 WHERE id = $1', [renderId, otherUserId]);
  try {
    expect((await page.request.get(`/api/v1/renders/${renderId}/pdf`)).status()).toBe(404);
    await page.goto(`/fertig/${renderId}`);
    await expect(page.getByText("Dokument nicht mehr verfügbar")).toBeVisible();
    await expect(page.getByRole("link", { name: "Herunterladen" })).toBeHidden();
  } finally {
    await db.$client.query('DELETE FROM "render" WHERE id = $1', [renderId]);
    await db.$client.query('DELETE FROM "user" WHERE id = $1', [otherUserId]);
    await db.$client.end();
  }
});

test("explains that an expired PDF is no longer available", async ({ page }) => {
  await signIn(page);
  const { renderId } = await renderInvoice(page);
  await page.goto(`/fertig/${renderId}`);
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();

  const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(join(pdfStorageDir, `${renderId}.pdf`), expired, expired);
  await page.getByRole("link", { name: "Eingaben ändern" }).click();

  await expect(page).toHaveURL(`/fertig/${renderId}`);
  await expect(page.getByText("Dokument nicht mehr verfügbar")).toBeVisible();
  await expect(page.getByText("nur begrenzt lange")).toBeVisible();
  expect((await page.request.get(`/api/v1/renders/${renderId}/pdf`)).status()).toBe(404);
  await capturePrMedia(page, "pdf-abgelaufen");
});

test("asks for sign-in when the session ends on the open completion page", async ({ page }) => {
  await signIn(page);
  const { renderId } = await renderInvoice(page);
  await page.goto(`/fertig/${renderId}`);
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();

  await page.context().clearCookies();
  await page.getByRole("link", { name: "Eingaben ändern" }).click();

  await expect(page).toHaveURL(/\/anmelden\?ziel=/);
  await expect(page.getByRole("button", { name: "Mit Single Sign-on anmelden" })).toBeVisible();
});
