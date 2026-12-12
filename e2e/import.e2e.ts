import { expect, test } from "@playwright/test";
import { invoice } from "./fixtures";
import { capturePrMedia } from "./pr-media";

const pdfWithoutEnvelope =
  "%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n2 0 obj <</Type/Pages/Kids[]/Count 0>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n";

test("restores the inputs of a generated PDF into the form", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  const pdf = await page.request.post("/api/v1/render", { data: { templateId: "rechnung", payload: invoice } });
  expect(pdf.status()).toBe(200);

  await page
    .getByLabel(/Ziehe ein PDF hierher/)
    .setInputFiles({ name: "rechnung.pdf", mimeType: "application/pdf", buffer: await pdf.body() });
  await expect(page.getByRole("heading", { level: 1, name: "PDF weiterbearbeiten" })).toBeVisible();
  await expect(page.getByText("Eingebettete Daten gefunden")).toBeVisible();
  await expect(page.getByText(/^Rechnung, erstellt mit Commit [0-9a-f]{7}\.$/)).toBeVisible();
  await expect(page.getByText("Passt zur aktuellen Fassung")).toBeVisible();
  await expect(page.getByText("Eingaben gültig")).toBeVisible();
  await capturePrMedia(page, "pdf-import");

  await page.getByRole("button", { name: "Im Formular öffnen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeVisible();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Hofmann Bau GmbH");
  await expect(page.getByRole("button", { name: /Angabe/ })).toBeHidden();
});

test("explains a PDF without embedded data", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();

  await page.getByLabel(/Ziehe ein PDF hierher/).setInputFiles({
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdfWithoutEnvelope),
  });
  await expect(page.getByText("Keine eingebetteten Daten")).toBeVisible();
  await expect(page.getByRole("heading", { name: "In diesem PDF stecken keine Eingabedaten" })).toBeVisible();
  await capturePrMedia(page, "pdf-ohne-daten");

  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "notiz.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByText("„notiz.txt“ ist kein PDF.")).toBeVisible();
});
