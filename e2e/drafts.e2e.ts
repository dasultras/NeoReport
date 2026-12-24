import { type Page, expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

const form = "/vorlagen/demo/rechnung";
const signIn = (page: Page) => page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
const customer = (page: Page) => page.getByLabel("Firma oder Name");
const notice = (page: Page) => page.getByText("Entwurf wiederhergestellt");
const storedInTab = (page: Page) => page.evaluate(() => JSON.stringify(sessionStorage));

test("returns to the opened link and keeps the inputs when the session ends before the PDF is made", async ({
  page,
}) => {
  await page.goto(form);
  await signIn(page);
  await expect(page).toHaveURL(form);
  await customer(page).fill("Hofmann Bau GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Beschreibung").fill("Wartung");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");

  await page.context().clearCookies();
  await page.getByRole("button", { name: "PDF erzeugen" }).first().click();
  await signIn(page);

  await expect(page).toHaveURL(`${form}?schritt=3`);
  await expect(notice(page)).toBeVisible();
  await expect(page.getByLabel("Einzelpreis netto in Euro")).toHaveValue("480,50");
  await capturePrMedia(page, "entwurf-wiederhergestellt");
  await page.getByRole("button", { name: "PDF erzeugen" }).first().click();
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();
  expect(await storedInTab(page)).not.toContain("Hofmann");
});

test("restores the inputs after leaving and reloading the form until the draft is discarded", async ({ page }) => {
  await page.goto(form);
  await signIn(page);
  await customer(page).fill("Hofmann Bau GmbH");
  await page.getByRole("link", { name: "Serienbrief" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief" })).toBeVisible();
  await page.goBack();
  await expect(customer(page)).toHaveValue("Hofmann Bau GmbH");
  await page.reload();
  await expect(customer(page)).toHaveValue("Hofmann Bau GmbH");

  await page.getByRole("button", { name: "Entwurf verwerfen" }).click();
  await expect(customer(page)).toHaveValue("");
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeFocused();
  await page.reload();
  await expect(customer(page)).toHaveValue("");
  await expect(notice(page)).toBeHidden();
});

test("deletes the drafts of every tab on sign-out", async ({ context, page }) => {
  await page.goto(form);
  await signIn(page);
  await customer(page).fill("Hofmann Bau GmbH");
  const other = await context.newPage();
  await other.goto(form);
  await customer(other).fill("Muster AG");

  await page.getByRole("button", { name: /^Benutzermenü/ }).click();
  await page.getByRole("menuitem", { name: "Abmelden" }).click();
  await Promise.all(
    [page, other].map(async (tab) => {
      await expect(tab.getByRole("button", { name: "Mit Single Sign-on anmelden" })).toBeVisible();
      expect(await storedInTab(tab)).not.toMatch(/Hofmann|Muster/);
    }),
  );
  await signIn(other);
  await expect(other).toHaveURL(form);
  await expect(customer(other)).toHaveValue("");
});

test("never shows a draft to another account, in the same tab or in one left open", async ({ context, page }) => {
  await page.goto(form);
  await signIn(page);
  await customer(page).fill("Hofmann Bau GmbH");
  const other = await context.newPage();
  await other.goto(form);
  await customer(other).fill("Muster AG");

  await context.clearCookies();
  await page.reload();
  // WHY: the development OIDC server only knows Alice
  await context.route("**/api/v1/me", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    return route.fulfill({ response, json: { ...(await response.json()), id: "bob", name: "Bob Example" } });
  });
  await signIn(page);

  await Promise.all(
    [page, other].map(async (tab) => {
      await expect(tab.getByRole("banner").getByText("Bob Example")).toBeVisible();
      await expect(customer(tab)).toHaveValue("");
      await expect(notice(tab)).toBeHidden();
      expect(await storedInTab(tab)).not.toMatch(/Hofmann|Muster/);
    }),
  );
});
