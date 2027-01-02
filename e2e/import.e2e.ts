import { type Page, expect, test } from "@playwright/test";
import { invoice } from "./fixtures";
import { capturePrMedia } from "./pr-media";

const pdfWithoutEnvelope =
  "%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n2 0 obj <</Type/Pages/Kids[]/Count 0>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page).toHaveTitle("Neues Dokument erstellen · NeoReport");
}

async function renderInvoice(page: Page) {
  const pdf = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(pdf.status()).toBe(200);
  return { name: "rechnung.pdf", mimeType: "application/pdf", buffer: await pdf.body() };
}

async function openImport(page: Page) {
  await page.goto("/import");
  await expect(page.getByRole("heading", { level: 1, name: "PDF weiterbearbeiten" })).toBeVisible();
}

test("restores the inputs of a generated PDF into the form", async ({ page }) => {
  await signIn(page);
  const pdf = await renderInvoice(page);

  await page.getByLabel(/Ziehe ein PDF hierher/).setInputFiles(pdf);
  await expect(page.getByRole("heading", { level: 1, name: "PDF weiterbearbeiten" })).toBeFocused();
  await expect(page).toHaveTitle("PDF weiterbearbeiten · NeoReport");
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Eingebettete Daten gefunden")).toBeVisible();
  await expect(page.getByText(/^Rechnung, erstellt mit Commit [0-9a-f]{7}\.$/)).toBeVisible();
  await expect(page.getByText("Passt zur aktuellen Fassung")).toBeVisible();
  await expect(page.getByText("Eingaben gültig")).toBeVisible();
  await capturePrMedia(page, "import-desktop");

  await page.getByRole("button", { name: "Im Formular öffnen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Hofmann Bau GmbH");
  await expect(page.getByRole("button", { name: /Angabe/ })).toBeHidden();
});

test("explains a PDF without embedded data", async ({ page }) => {
  await signIn(page);

  await page.getByLabel(/Ziehe ein PDF hierher/).setInputFiles({
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdfWithoutEnvelope),
  });
  await expect(page.getByText("Keine eingebetteten Daten")).toBeVisible();
  await expect(page.getByRole("heading", { name: "In diesem PDF stecken keine Eingabedaten" })).toBeVisible();
  await expect(page.getByText("1 kB", { exact: true })).toBeVisible();
  await capturePrMedia(page, "pdf-ohne-daten");

  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "notiz.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByText("„notiz.txt“ ist kein PDF.")).toBeVisible();
});

test("explains a PDF whose template is gone", async ({ page }) => {
  await signIn(page);
  const pdf = await renderInvoice(page);
  await page.route("**/api/v1/templates", async (route) => {
    const response = await route.fetch();
    const templates: { id: string }[] = await response.json();
    await route.fulfill({ response, json: templates.filter((template) => template.id !== "rechnung") });
  });
  await openImport(page);

  await page.locator('input[type="file"]').setInputFiles(pdf);
  await expect(page.getByText("Die Vorlage „rechnung“ gibt es im Vorlagen-Repository nicht (mehr).")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Die Vorlage gibt es nicht mehr" })).toBeVisible();

  await page.unrouteAll();
  await page.getByRole("main").locator('input[type="file"]').nth(1).setInputFiles(pdf);
  await expect(page.getByRole("heading", { level: 1, name: "PDF weiterbearbeiten" })).toBeFocused();
  await expect(page.getByText("Eingaben gültig")).toBeVisible();
});

test("shows the error page when the templates cannot be loaded", async ({ page }) => {
  await signIn(page);
  const pdf = await renderInvoice(page);
  await page.route("**/api/v1/templates", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await openImport(page);

  await page.locator('input[type="file"]').setInputFiles(pdf);
  await expect(page.getByRole("heading", { level: 1, name: "Das hat nicht geklappt" })).toBeFocused();
  await expect(page.getByText("Die Vorlagen konnten nicht geladen werden.")).toBeVisible();
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("stacks the change table and keeps the page within the viewport", async ({ page }) => {
    await signIn(page);
    const pdf = await renderInvoice(page);
    await page.route("**/api/v1/templates/demo/rechnung/schema", async (route) => {
      const response = await route.fetch();
      const schema = await response.json();
      const { kunde, rechnung } = schema.properties;
      kunde.properties.firmenname = { ...kunde.properties.name, "x-renamed-from": "name" };
      delete kunde.properties.name;
      kunde.required = kunde.required?.map((key: string) => (key === "name" ? "firmenname" : key));
      delete rechnung.properties.datum;
      rechnung.required = rechnung.required?.filter((key: string) => key !== "datum");
      await route.fulfill({ response, json: schema });
    });
    await openImport(page);

    await page.locator('input[type="file"]').setInputFiles(pdf);
    const table = page.getByRole("table", { name: "Änderungen" });
    await expect(table.getByText("umbenannt")).toBeVisible();
    await expect(table.getByText("rechnung.datum")).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Feld" })).toBeHidden();
    expect(
      (await page.getByRole("button", { name: "Im Formular öffnen" }).boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    await capturePrMedia(page, "import-mobile");
  });
});
