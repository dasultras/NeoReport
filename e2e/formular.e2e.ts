import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { capturePrMedia } from "./pr-media";

test("fills an invoice with live preview, downloads the PDF and edits it again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeVisible();
  const preview = page.getByRole("img", { name: "Vorschau: Rechnung" });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview).not.toHaveJSProperty("naturalWidth", 0);

  await page.getByLabel("Firma oder Name").fill("Hofmann Bau GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByLabel("Beschreibung").fill("Wartung der Heizungsanlage");
  const rendered = await preview.getAttribute("src");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");
  await expect(page.getByRole("button", { name: /Angabe/ })).toBeHidden();
  await expect(preview).not.toHaveAttribute("src", rendered ?? "");
  await capturePrMedia(page, "formular-vorschau");

  await page.getByRole("button", { name: "PDF erzeugen" }).first().click();
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();
  await expect(page).toHaveURL(/\/fertig\/[0-9a-f-]{36}$/);

  await page.reload();
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();
  await expect(page.getByText("Rechnung", { exact: true })).toBeVisible();
  await expect(page.getByText('"templateId": "rechnung"')).toBeVisible();
  await capturePrMedia(page, "pdf-erzeugt");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Herunterladen" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("rechnung.pdf");
  const envelope = await extractEnvelope(await readFile(await download.path()));
  expect(envelope?.payload).toMatchObject({ kunde: { name: "Hofmann Bau GmbH" } });

  await page.getByRole("link", { name: "Eingaben ändern" }).click();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Hofmann Bau GmbH");
});

for (const templateId of ["arbeitszeugnis", "brief", "rechnung"]) {
  test(`previews the empty ${templateId} form with example values`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
    await page.goto(`/vorlagen/${templateId}`);

    const preview = page.getByRole("img", { name: /^Vorschau/ });
    await expect(preview).toBeVisible({ timeout: 30_000 });
    await expect(preview).not.toHaveJSProperty("naturalWidth", 0);
    await expect(page.getByText("Die Vorschau passt noch nicht")).toBeHidden();
  });
}

test("leaves optional choices empty instead of preselecting the first option", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await page.goto("/vorlagen/brief?schritt=2");

  await expect(page.getByLabel("Versandart")).toHaveValue("");
});
