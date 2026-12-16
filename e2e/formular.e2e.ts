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
  await capturePrMedia(page, "pdf-erzeugt");
  await page.getByText("Technische Details").click();
  await expect(page.getByText('"templateId": "rechnung"')).toBeVisible();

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
  await page.route("**/api/v1/templates/brief", async (route) => {
    const response = await route.fetch();
    const template: { schema: { properties: Record<string, unknown> } } = await response.json();
    template.schema.properties = {
      versandart: { type: "string", title: "Versandart", enum: ["Post", "Kurier"] },
      ...template.schema.properties,
    };
    await route.fulfill({ response, json: template });
  });
  await page.goto("/vorlagen/brief");

  const delivery = page.getByRole("combobox", { name: "Versandart" });
  await expect(delivery.getByRole("option")).toHaveText(["Bitte wählen", "Post", "Kurier"]);
  await expect(delivery).toHaveValue("");
});

test("marks the fields from a 422 and jumps to the first one", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await page.getByRole("button", { name: /^\d+ Angaben fehlen$/ }).click();
  await expect(page.getByLabel("Firma oder Name")).toBeFocused();
  await capturePrMedia(page, "formular-desktop");

  await page.getByLabel("Firma oder Name").fill("Hofmann Bau GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Beschreibung").fill("Wartung");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");
  await page.route("**/api/v1/render", (route) =>
    route.fulfill({
      status: 422,
      json: { error: "Invalid payload", details: [{ property: ".kunde.plz", message: "Gib eine gültige PLZ ein." }] },
    }),
  );
  await page.getByRole("button", { name: "PDF erzeugen" }).first().click();

  await expect(page.getByText("Einige Angaben passen nicht zur Vorlage.")).toBeVisible();
  await expect(page.getByLabel("PLZ")).toBeFocused();
  await expect(page.getByText("Gib eine gültige PLZ ein.")).toBeVisible();
  await capturePrMedia(page, "formular-feldfehler");
});

test("shows the not-found page for an unknown template", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await page.goto("/vorlagen/mahnung");

  await expect(page.getByRole("heading", { level: 1, name: "Vorlage nicht gefunden" })).toBeVisible();
  await expect(page).toHaveTitle("Vorlage nicht gefunden · NeoReport");
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("switches between inputs and preview", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await page.getByRole("link", { name: /^Rechnung/ }).click();
    await expect(page.getByLabel("Firma oder Name")).toBeVisible();
    await expect(page.getByRole("button", { name: "PDF erzeugen" })).toBeHidden();
    await capturePrMedia(page, "formular-mobile");

    await page.getByRole("button", { name: "Vorschau" }).click();
    await expect(page.getByRole("img", { name: "Vorschau: Rechnung" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Firma oder Name")).toBeHidden();
    await capturePrMedia(page, "formular-mobile-vorschau");
  });
});
