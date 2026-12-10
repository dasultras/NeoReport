import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test("sorts and searches the templates of the instance", async ({ page }) => {
  await page.goto("/mock");
  const mainNav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await mainNav.getByRole("link", { name: "Verwaltung" }).click();

  await expect(page).toHaveURL(/\/mock\/verwaltung\/vorlagen$/);
  await expect(mainNav.getByRole("link", { name: "Verwaltung" })).toHaveAttribute("aria-current", "page");
  await expect(mainNav.getByRole("link", { name: "Dokument erstellen" })).not.toHaveAttribute("aria-current");
  const rows = page.getByRole("table", { name: "Vorlagen" }).locator("tbody tr");
  await expect(rows).toHaveCount(8);
  await capturePrMedia(page, "verwaltung-vorlagen");

  const schema = page.getByRole("columnheader", { name: "Schema" });
  await schema.getByRole("button").click();
  await expect(schema).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("Gebührenbescheid");
  await schema.getByRole("button").click();
  await expect(schema).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText("Aktenvermerk");

  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("kasse");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Gebührenbescheid");
});

test("retries a failed job and updates the failure count", async ({ page }) => {
  await page.goto("/mock/verwaltung/auftraege?status=fehlgeschlagen");
  const jobsLink = page.getByRole("navigation", { name: "Verwaltung" }).getByRole("link", { name: /Aufträge/ });
  const rows = page.getByRole("table", { name: "Aufträge" }).locator("tbody tr");
  await expect(jobsLink).toHaveAccessibleName(/2 fehlgeschlagen$/);
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: "Auftrag abbrechen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Auftrag J-2290 abbrechen?");
  await dialog.getByRole("button", { name: "Zurück" }).click();
  await expect(dialog).toBeHidden();
  await capturePrMedia(page, "verwaltung-auftraege");

  await page.getByRole("button", { name: "Jetzt erneut versuchen" }).click();
  await expect(page.getByText("Auftrag neu gestartet")).toBeVisible();
  await expect(jobsLink).toHaveAccessibleName(/1 fehlgeschlagen$/);
  await expect(rows).toHaveCount(1);
});

test("filters, pages and exports the protocol", async ({ page }) => {
  await page.goto("/mock/verwaltung/protokoll?zeitraum=30-tage");
  const rows = page.getByRole("table", { name: "Protokolleinträge" }).locator("tbody tr");
  await expect(rows).toHaveCount(10);
  await expect(page.getByText("1–10 von 58 Einträgen")).toBeVisible();

  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByText("11–20 von 58 Einträgen")).toBeVisible();

  await page.getByLabel("Aktion").selectOption("anmeldung");
  await expect(page).toHaveURL(/aktion=anmeldung/);
  await expect(rows).toHaveCount(8);
  await capturePrMedia(page, "verwaltung-protokoll");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Als CSV exportieren" }).click();
  expect((await download).suggestedFilename()).toBe("protokoll-30-tage.csv");
});

test("creates and revokes API keys", async ({ page }) => {
  await page.goto("/mock/verwaltung/zugaenge");
  const keys = page.getByRole("table", { name: "API-Schlüssel" }).locator("tbody tr");
  await expect(keys).toHaveCount(2);

  await page.getByRole("button", { name: "Schlüssel erstellen" }).click();
  const create = page.getByRole("button", { name: "Erstellen", exact: true });
  await create.click();
  await expect(page.getByText("Gib an, wofür der Schlüssel ist.")).toBeVisible();
  await page.getByLabel("Wofür ist der Schlüssel?").fill("Fachverfahren Ordnungsamt");
  await create.click();
  await expect(page.getByText("Er wird nur jetzt angezeigt.")).toBeVisible();
  await expect(keys).toHaveCount(3);
  await capturePrMedia(page, "verwaltung-zugaenge");

  await keys.filter({ hasText: "Fachverfahren Bau" }).getByRole("button", { name: "Widerrufen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
  await expect(keys).toHaveCount(2);
  await expect(keys.filter({ hasText: "Fachverfahren Bau" })).toHaveCount(0);
});
