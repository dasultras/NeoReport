import { type Page, expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test.describe.configure({ mode: "parallel" });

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

test("keeps a cleared field empty instead of restoring its default", async ({ page }) => {
  await page.goto(`${form}?schritt=4`);
  await signIn(page);
  const days = page.getByLabel("Zahlungsziel in Tagen");
  await expect(days).toHaveValue("14");
  await days.fill("");
  await page.reload();
  await expect(notice(page)).toBeVisible();
  await expect(days).toHaveValue("");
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

// WHY: Chromium can hang on a page change when Playwright intercepts requests while the compiler loads packages synchronously
const withoutPreview = (page: Page) => page.route("**/*.wasm", (route) => route.abort());

// WHY: a field that the template has dropped is invisible in the form, but would still end up in the PDF
async function dropCostCenter(page: Page) {
  await page.route("**/api/v1/templates/demo/rechnung", async (route) => {
    const response = await route.fetch();
    const template = await response.json();
    delete template.schema.properties.rechnung.properties.kostenstelle;
    await route.fulfill({ response, json: template });
  });
}

test("forgets a dropped field, whether the template changes before a reload or while filling in", async ({ page }) => {
  await withoutPreview(page);
  await page.goto(`${form}?schritt=2`);
  await signIn(page);
  await page.getByLabel("Kostenstelle").fill("4711");
  await page.reload();
  await expect(page.getByLabel("Kostenstelle")).toHaveValue("4711");

  await dropCostCenter(page);
  // WHY: the router loads a page again when its current address is opened once more
  await page.getByRole("button", { name: "Welche Rechnung ist das?" }).click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  await page.goto(`${form}?schritt=2`);
  await expect(page.getByLabel("Rechnungsnummer")).toBeVisible();
  await expect(page.getByLabel("Kostenstelle")).toBeHidden();
  await expect(notice(page)).toBeHidden();
  expect(await storedInTab(page)).not.toContain("4711");
});

test("does not fall back to older DMS data of a changed template while the DMS is down", async ({ page }) => {
  await withoutPreview(page);
  const payload = { kunde: { name: "Example GmbH" }, rechnung: { kostenstelle: "4711" } };
  await page.route("**/prefill?*", (route) => route.fulfill({ json: { context: { objectId: "42" }, payload } }));
  await page.goto(`${form}?dmsObjectId=42`);
  await signIn(page);
  await expect(customer(page)).toHaveValue("Example GmbH");
  await customer(page).fill("Hofmann Bau GmbH");

  await dropCostCenter(page);
  await page.route("**/prefill?*", (route) => route.fulfill({ status: 502, json: { error: "down" } }));
  await page.reload();
  await expect(page.getByText("Die Angaben aus dem DMS konnten nicht geladen werden.")).toBeVisible();
  await expect(customer(page)).toHaveValue("");
  expect(await storedInTab(page)).not.toContain("4711");
});

test("keeps the inputs of two documents apart while their DMS data cannot be loaded", async ({ page }) => {
  const [first, second] = ["999998", "999999"].map((id) => `${form}?dmsObjectId=${id}`) as [string, string];
  await page.goto(first);
  await signIn(page);
  await customer(page).fill("Hofmann Bau GmbH");
  await page.goto(second);
  await expect(page.getByText("Die Angaben aus dem DMS konnten nicht geladen werden.")).toBeVisible();
  await expect(customer(page)).toHaveValue("");
  await page.goto(first);
  await expect(customer(page)).toHaveValue("Hofmann Bau GmbH");
});

test("keeps newer inputs when an earlier PDF is finished late", async ({ page }) => {
  const { promise: answer, resolve: finish } = Promise.withResolvers<void>();
  await page.route("**/api/v1/render", async (route) => {
    await answer;
    await route.fulfill({ status: 200, headers: { "X-Render-Id": crypto.randomUUID() }, body: "" });
  });
  await page.goto(form);
  await signIn(page);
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
  await page.getByRole("button", { name: "PDF erzeugen" }).first().click();

  await page.getByRole("link", { name: "Serienbrief" }).click();
  await page.getByRole("link", { name: "Dokument erstellen" }).click();
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await customer(page).fill("Muster AG");
  finish();
  await expect(page).toHaveURL(/\/fertig\//);
  expect(await storedInTab(page)).toContain("Muster AG");
});

test("leaves no draft for the next account when the browser storage is full", async ({ context, page }) => {
  await context.route("**/*.wasm", (route) => route.abort());
  await page.goto(form);
  await signIn(page);
  const other = await context.newPage();
  await other.goto(form);
  await customer(other).fill("Hofmann Bau GmbH");
  await page.evaluate(() => {
    for (let size = 5_000_000; size >= 1; size = Math.floor(size / 2)) {
      try {
        localStorage.setItem(`voll-${size}`, "x".repeat(size));
      } catch {
        // The next smaller block may still fit
      }
    }
  });

  await page.getByRole("button", { name: /^Benutzermenü/ }).click();
  await page.getByRole("menuitem", { name: "Abmelden" }).click();
  await context.route("**/api/v1/me", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    return route.fulfill({ response, json: { ...(await response.json()), id: "bob".repeat(20), name: "Bob Example" } });
  });
  await signIn(page);
  await expect(other.getByRole("banner").getByText("Bob Example")).toBeVisible();
  await expect(customer(other)).toHaveValue("");

  await page.goto(form);
  await customer(page).fill("Muster AG");
  await Promise.all([page, other].map(async (tab) => expect(await storedInTab(tab)).not.toMatch(/Hofmann|Muster/)));
});

test("starts over when a late reload brings a template without a filled field", async ({ page }) => {
  await withoutPreview(page);
  await page.goto(`${form}?schritt=2`);
  await signIn(page);
  await page.getByLabel("Kostenstelle").fill("4711");
  await dropCostCenter(page);
  // WHY: this is what actions such as publishing a template do once they finish, even after the person has moved on
  await page.evaluate("window.__TSR_ROUTER__.invalidate()");
  await expect(page.getByLabel("Kostenstelle")).toBeHidden();
  await page.getByLabel("Rechnungsnummer").fill("RE-2026-0001");
  expect(await storedInTab(page)).not.toContain("4711");
});
