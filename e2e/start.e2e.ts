import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

const pdfWithoutEnvelope =
  "%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n2 0 obj <</Type/Pages/Kids[]/Count 0>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n";

test("searches and sorts the templates", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page).toHaveTitle("Neues Dokument erstellen · NeoReport");
  const cards = page.getByRole("region", { name: "Vorlagen" }).getByRole("link");
  await expect(cards.first()).toHaveText(/^Arbeitszeugnis/);
  await capturePrMedia(page, "start-desktop");

  await page.getByLabel("Sortierung").selectOption("Titel, Z–A");
  await expect(cards.first()).toHaveText(/^Rechnung/);

  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("Mahnung");
  await expect(page.getByText("Keine passende Vorlage")).toBeVisible();
  await expect(page.getByText("0 Vorlagen")).toBeVisible();
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: "Alle Vorlagen zeigen" }).click();
  await expect(page.getByRole("searchbox", { name: "Vorlagen durchsuchen" })).toHaveValue("");
  await expect(cards.first()).toHaveText(/^Rechnung/);
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("opens a PDF from the mobile button", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(page.getByText(/Ziehe ein PDF hierher/)).toBeHidden();
    await expect(page.locator("label").filter({ hasText: /^PDF weiterbearbeiten$/ })).toBeVisible();
    await capturePrMedia(page, "start-mobile");

    await page.getByLabel("PDF weiterbearbeiten", { exact: true }).setInputFiles({
      name: "scan.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(pdfWithoutEnvelope),
    });
    await expect(page.getByRole("heading", { level: 1, name: "PDF weiterbearbeiten" })).toBeVisible();
    await expect(page.getByText("Keine eingebetteten Daten")).toBeVisible();
  });
});
