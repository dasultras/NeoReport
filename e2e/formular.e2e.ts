import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { capturePrMedia } from "./pr-media";

test.describe.configure({ mode: "parallel" });

test("fills an invoice with live preview, downloads the PDF and edits it again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeVisible();
  const preview = page.getByRole("region", { name: "Vorschauseite" });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview.getByRole("button", { name: / bearbeiten$/ }).first()).toBeVisible({ timeout: 30_000 });
  const exampleNotice = page.getByText("Fehlende Angaben sind mit Beispielwerten gefüllt.");
  await expect(exampleNotice).toBeVisible();
  await capturePrMedia(page, "vorschau-beispielwerte");

  await page.getByLabel("Firma oder Name").fill("Hofmann Bau GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByLabel("Kostenstelle").fill("4711");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByLabel("Beschreibung").fill("Wartung der Heizungsanlage");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");
  await expect(page.getByRole("button", { name: /Angabe/ })).toBeHidden();
  await expect(exampleNotice).toBeHidden();
  await expect(preview.getByRole("button", { name: "Beschreibung bearbeiten" })).toBeVisible();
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
  await expect(page.getByText("Trag sie bei Bedarf neu ein: Kostenstelle.")).toBeVisible();
  await capturePrMedia(page, "interne-angaben");
});

test("builds the preview again after its fonts failed to load", async ({ page }) => {
  await page.goto("/vorlagen/demo/rechnung");
  await page.route("**/api/v1/fonts/demo", (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  const failure = page.getByText("Die Vorschau konnte nicht aktualisiert werden.");
  await expect(failure).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Firma oder Name").fill("Hofmann Bau GmbH");
  await expect(page.getByRole("button", { name: "Firma oder Name bearbeiten" }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(failure).toBeHidden();
});

test("links the active invoice field to its position in the preview across steps", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  const preview = page.getByRole("region", { name: "Vorschauseite" });
  const name = preview.getByRole("button", { name: "Firma oder Name bearbeiten" });
  await page.getByLabel("Firma oder Name").focus();
  await expect(name).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await page.keyboard.press("Tab");
  const extra = preview.getByRole("button", { name: "Zusatz bearbeiten" });
  await expect(extra).toHaveAttribute("aria-current", "true");
  await expect(page.getByLabel("Zusatz")).toHaveValue("");
  await page.getByLabel("Land", { exact: true }).click();
  await expect(preview.getByRole("button", { name: "Land bearbeiten" })).toHaveAttribute("aria-current", "true");
  await expect(extra).toHaveCount(0);
  await preview.getByRole("button", { name: "Rechnungsnummer bearbeiten" }).first().click();
  await expect(page.getByLabel("Rechnungsnummer")).toBeFocused();
  await name.click();
  await expect(page.getByLabel("Firma oder Name")).toBeFocused();
  await page.getByLabel("Firma oder Name").fill("Beispiel");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispiel");
  await expect(name).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "Ort bearbeiten" })).toHaveCount(0);
});

test("keeps the PDF view while editing the ticket on page three", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Hafenführung/ }).click();
  const preview = page.getByRole("region", { name: "Vorschauseite" });
  await preview.getByRole("button", { name: "Inhaltsverzeichnis" }).click({ timeout: 30_000 });
  const zoom = preview.getByRole("textbox", { name: "Zoomstufe" });
  await zoom.fill("55");
  await zoom.press("Enter");
  await preview.getByRole("treeitem", { name: "Eintrittskarte" }).click();
  const ticket = preview.getByRole("button", { name: "Buchungsnummer bearbeiten" });
  await expect(ticket).toBeInViewport();
  await ticket.click();
  const input = page.getByRole("textbox", { name: "Buchungsnummer" });
  await expect(input).toBeFocused();
  const settings = preview.getByRole("button", { name: "Vorschau-Einstellungen" });
  const highlights = page.getByRole("switch", { name: "Alle Felder markieren" });
  const meetingPoint = preview.getByRole("button", { name: "Treffpunkt bearbeiten" }).last();
  await expect(page.getByText("Prüfe die markierten Eingaben.")).toHaveCount(0);
  await expect(highlights).toBeHidden();
  await settings.click();
  await expect(highlights).toBeChecked();
  await highlights.click();
  await expect(highlights).not.toBeChecked();
  await expect(ticket).toHaveAttribute("aria-current", "true");
  await expect(ticket).toHaveCSS("opacity", "1");
  await expect(meetingPoint).toHaveCSS("opacity", "0");
  await capturePrMedia(page, "vorschau-eintrittskarte");
  await highlights.press("Space");
  await expect(highlights).toBeChecked();
  await expect(meetingPoint).toHaveCSS("opacity", "1");
  await highlights.press("Escape");
  await expect(settings).toBeFocused();
  const width = (await ticket.boundingBox())!.width;
  await input.fill("AB");
  await expect.poll(async () => (await ticket.boundingBox())?.width).toBeLessThan(width);
  await expect(ticket).toBeInViewport();
  await expect(input).toBeFocused();
  await expect(zoom).toHaveValue("55");
  await expect(preview.getByRole("treeitem", { name: "Eintrittskarte" })).toBeVisible();
});

test("remembers field highlighting across templates and reloads", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Hafenführung/ }).click();
  const settings = page.getByRole("button", { name: "Vorschau-Einstellungen" });
  const highlights = page.getByRole("switch", { name: "Alle Felder markieren" });
  await settings.click();
  await expect(highlights).toBeChecked();
  await highlights.click();

  await page.goto("/vorlagen/demo/rechnung");
  await settings.click();
  await expect(highlights).not.toBeChecked();
  await highlights.click();

  await page.reload();
  await settings.click();
  await expect(highlights).toBeChecked();
});

for (const templateId of ["arbeitszeugnis", "brief", "rechnung"]) {
  test(`previews the empty ${templateId} form with example values`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
    await page.goto(`/vorlagen/demo/${templateId}`);

    const preview = page.getByRole("region", { name: "Vorschauseite" });
    await expect(preview).toBeVisible({ timeout: 30_000 });
    await expect(preview.getByRole("button", { name: / bearbeiten$/ }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Die Vorschau konnte nicht aktualisiert werden.")).toBeHidden();
  });
}

test("leaves optional choices empty instead of preselecting the first option", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await page.goto("/vorlagen/demo/brief");

  const delivery = page.getByRole("combobox", { name: "Versandart" });
  await expect(delivery.getByRole("option")).toHaveText(["Bitte wählen", "Post", "Kurier"]);
  await expect(delivery).toHaveValue("");
});

test("edits address lines as one block and follows the selected line in the preview", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: /^Geschäftsbrief/ }).click();
  await page.getByRole("button", { name: "Weiter" }).click();
  const address = page.getByRole("textbox", { name: "Anschrift" });
  await address.press("Tab");
  await expect(page.getByText("Zeile 1: Diese Angabe fehlt noch.")).toBeVisible();
  const lines = "Musterfirma\nAm Markt 8\n20457 Hamburg";
  await address.fill(lines);
  const marks = page.getByRole("button", { name: "Adresszeile bearbeiten" });
  await expect(marks).toHaveCount(3, { timeout: 30_000 });
  await marks.nth(1).click();
  await expect(address).toBeFocused();
  await expect(address).toHaveJSProperty("selectionStart", 12);
  await expect(marks.nth(1)).toHaveAttribute("aria-current", "true");
  await capturePrMedia(page, "vorschau-anschrift");
  await address.press("Control+x");
  await expect(address).toHaveValue("Musterfirma\n20457 Hamburg");
  await address.press("Control+v");
  await expect(address).toHaveValue(lines);
  await address.press("Alt+Shift+ArrowDown");
  await expect(address).toHaveValue(lines + "\n20457 Hamburg");
  await expect(marks).toHaveCount(4);
  await expect(marks.nth(3)).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: "Zeile 4 entfernen" }).click();
  await expect(address).toHaveValue(lines);
  await address.press("Control+a");
  await address.press("Control+x");
  await expect(address).toHaveValue("");
  await address.press("Control+v");
  await expect(address).toHaveValue(lines);
  await page.getByRole("button", { name: "Zeile hinzufügen" }).click();
  await expect(address).toHaveValue(lines + "\n");
  await expect(address).toBeFocused();
  await address.fill("A\nB\nC\nD\nE\nF\nG");
  await expect(page.getByText("Höchstens 6 Zeilen.")).toBeVisible();
  await expect(address).toHaveValue("A\nB\nC\nD\nE\nF\nG");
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
  await page.goto("/vorlagen/demo/mahnung");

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
    await expect(page.getByRole("region", { name: "Vorschauseite" })).toBeVisible({ timeout: 30_000 });
    const settings = page.getByRole("button", { name: "Vorschau-Einstellungen" });
    await expect(settings).toBeInViewport();
    await expect(page.getByLabel("Firma oder Name")).toBeHidden();
    await capturePrMedia(page, "formular-mobile-vorschau");
    await settings.tap();
    const highlights = page.getByRole("switch", { name: "Alle Felder markieren" });
    await expect(highlights).toBeInViewport({ ratio: 1 });
    await highlights.tap();
    await expect(highlights).not.toBeChecked();
    await settings.tap();
    await page.getByRole("button", { name: "Rechnungsdatum bearbeiten" }).tap();
    await expect(page.getByLabel("Rechnungsdatum")).toBeFocused();
  });
});
