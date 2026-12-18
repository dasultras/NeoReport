import { randomUUID } from "node:crypto";
import { type Page, expect, test } from "@playwright/test";
import { invoice } from "./fixtures";
import { capturePrMedia } from "./pr-media";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page).toHaveTitle("Neues Dokument erstellen · NeoReport");
}

async function renderInvoice(page: Page) {
  await signIn(page);
  const response = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(response.status()).toBe(200);
  return response.headers()["x-render-id"]!;
}

test("shows the loading view, then the result with collapsed technical details", async ({ page }) => {
  const renderId = await renderInvoice(page);
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/v1/renders/*/pdf", async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/fertig/${renderId}`);

  await expect(page.getByRole("status").filter({ hasText: "Dokument wird geladen…" })).toBeAttached();
  await expect(page.getByRole("main")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  release();

  await expect(page.getByRole("heading", { level: 1, name: "PDF erzeugt" })).toBeFocused();
  await expect(page).toHaveTitle("PDF erzeugt · NeoReport");
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Herunterladen" })).toBeVisible();
  await expect(page.getByText('"templateId": "rechnung"')).toBeHidden();
  await capturePrMedia(page, "fertig-desktop");

  await page.getByText("Technische Details").click();
  await expect(page.getByText('"templateId": "rechnung"')).toBeVisible();
});

test("shows the not-found page for an unknown document", async ({ page }) => {
  await signIn(page);
  await page.goto(`/fertig/${randomUUID()}`);

  await expect(page.getByRole("heading", { level: 1, name: "Dokument nicht mehr verfügbar" })).toBeVisible();
  await expect(page).toHaveTitle("Dokument nicht mehr verfügbar · NeoReport");
  await expect(page.getByRole("link", { name: "Zur Startseite", exact: true })).toBeVisible();
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("stacks the actions and keeps the page within the viewport", async ({ page }) => {
    const renderId = await renderInvoice(page);
    await page.goto(`/fertig/${renderId}`);
    await expect(page.getByRole("heading", { level: 1, name: "PDF erzeugt" })).toBeVisible();

    const home = await page.getByRole("main").getByRole("link", { name: "Zur Startseite" }).boundingBox();
    expect(home?.width).toBeGreaterThan(300);
    expect((await page.getByText("Technische Details").boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    await capturePrMedia(page, "fertig-mobile");
  });
});
