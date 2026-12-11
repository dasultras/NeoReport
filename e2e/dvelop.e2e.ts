import { type Page, expect, test } from "@playwright/test";
import { fakeObjects, fakeRepoId, fakeSessions } from "../packages/adapter-dvelop/src/fake-dvelop";
import { invoice } from "./fixtures";
import { dvelopUrl, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

type FakeState = {
  objects: { id: string; category: string; properties: Record<string, string[]>; versions: { id: string }[] }[];
  children: Record<string, string[]>;
};

test.use({ baseURL: dvelopUrl });
test.describe.configure({ mode: "serial" });

function entry(docId: string, mode: "create" | "edit") {
  return `/api/v1/dms/dvelop/client?${new URLSearchParams({ repoId: fakeRepoId, docId, mode })}`;
}

async function fake(page: Page, path: string, data: unknown = {}): Promise<FakeState> {
  const response = await page.request.post(`${fakeDvelopUrl}/_fake/${path}`, { data });
  expect(response.ok()).toBe(true);
  return response.json();
}

async function fillInvoice(page: Page, invoiceNumber: string, costCenter: string) {
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Hofmann Bau GmbH");
  await expect(page.getByLabel("Kundennummer")).toHaveValue("K-10233");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Rechnungsnummer").fill(invoiceNumber);
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByLabel("Kostenstelle").selectOption(costCenter);
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Beschreibung").fill("Wartung der Heizungsanlage");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");
}

async function storeVia(page: Page, button: string) {
  const [response] = await Promise.all([
    page.waitForResponse(`**/api/v1/dms/dvelop/${fakeRepoId}/documents`),
    page.getByRole("button", { name: button }).first().click(),
  ]);
  return response;
}

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.writer, url: dvelopUrl }]);
  await fake(page, "reset");
});

test("creates an invoice from the customer file in the chosen target category", async ({ page }) => {
  await page.goto(entry(fakeObjects.folder, "create"));
  await expect(page).toHaveURL(/\/dms\/dvelop\?/);
  await expect(page.getByRole("banner").getByText("Wim Writer")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `Dokument in Kundenakte ${fakeObjects.folder} erstellen` }),
  ).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByText(/abgelegt als Schriftverkehr$/)).toBeVisible();
  await expect(page.getByText("KD-2026-0042")).toBeVisible();
  await capturePrMedia(page, "dvelop-kontext");

  await page.getByRole("link", { name: "Weiter mit Ausgangsrechnung" }).click();
  await expect(page.getByText("Ablage in d.velop als Ausgangsrechnung")).toBeVisible();
  await expect(page.getByText("Rechnungsnummer: Bitte einen Wert angeben.")).toBeVisible();
  await fillInvoice(page, "RE-DV-1", "4711");
  const response = await storeVia(page, "In d.velop ablegen");
  expect(response.status()).toBe(201);
  const { objectId } = await response.json();

  await expect(page.getByRole("heading", { name: "Im DMS abgelegt" })).toBeVisible();
  await expect(page.getByRole("main").getByText(objectId, { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("1_1", { exact: true })).toBeVisible();
  const state = await fake(page, "state");
  expect(state.children[fakeObjects.folder]).toEqual([objectId]);
  expect(state.objects.find(({ id }) => id === objectId)).toMatchObject({
    category: "RECH",
    properties: { "31": ["Hofmann Bau GmbH"], "32": ["K-10233"], "40": ["RE-DV-1"], "42": ["4711"] },
  });
});

test("keeps the stored file when the folder link fails and repairs the link", async ({ page }) => {
  await fake(page, "fail-links", { enabled: true });
  await page.goto(
    `/vorlagen/rechnung?${new URLSearchParams({ repoId: fakeRepoId, docId: fakeObjects.folder, bindingId: "rechnung-ausgang" })}`,
  );
  await fillInvoice(page, "RE-DV-2", "4712");
  const response = await storeVia(page, "In d.velop ablegen");
  expect(response.status()).toBe(201);
  const { objectId } = await response.json();
  await expect(page.getByText("Datei gespeichert, Aktenlink fehlgeschlagen")).toBeVisible();
  expect((await fake(page, "state")).children[fakeObjects.folder]).toEqual([]);

  await fake(page, "fail-links", { enabled: false });
  await page.getByRole("button", { name: "Aktenverknüpfung reparieren" }).click();
  await expect(page.getByText("Mit der Akte verknüpft")).toBeVisible();
  await expect(page.getByText("Datei gespeichert, Aktenlink fehlgeschlagen")).toBeHidden();
  const state = await fake(page, "state");
  expect(state.children[fakeObjects.folder]).toEqual([objectId]);
  expect(state.objects.filter(({ category }) => category === "RECH")).toHaveLength(2);
});

test("re-edits a stored invoice as a new version and stops on a concurrent change", async ({ page }) => {
  const created = await page.request.post(`/api/v1/dms/dvelop/${fakeRepoId}/documents`, {
    data: {
      contextDocId: fakeObjects.folder,
      bindingId: "rechnung-ausgang",
      mode: "new",
      payload: {
        ...invoice,
        kunde: { ...invoice.kunde, kundennummer: "K-10233" },
        rechnung: { ...invoice.rechnung, kostenstelle: "4711" },
      },
    },
  });
  expect(created.status()).toBe(201);
  const { objectId } = await created.json();

  await page.goto(entry(objectId, "edit"));
  await expect(page.getByRole("heading", { name: /bearbeiten$/ })).toBeVisible();
  await page.getByRole("button", { name: "Eingaben bearbeiten" }).click();
  await expect(page.getByText(`Neue Version von Dokument ${objectId}`)).toBeVisible();
  await page.getByLabel("Änderungsgrund").fill("Kostenstelle korrigiert");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Kostenstelle").selectOption("4800");
  await capturePrMedia(page, "dvelop-reedit");

  await fake(page, `objects/${objectId}/versions`);
  expect((await storeVia(page, "Als neue Version ablegen")).status()).toBe(409);
  await expect(page.getByText("Das Dokument wurde inzwischen geändert")).toBeVisible();
  await page.getByRole("link", { name: "Aktuelle Fassung laden" }).click();
  await expect(page.getByText("1_1-concurrent")).toBeVisible();

  await page.getByRole("button", { name: "Eingaben bearbeiten" }).click();
  await page.getByLabel("Änderungsgrund").fill("Kostenstelle korrigiert");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Kostenstelle").selectOption("4800");
  const response = await storeVia(page, "Als neue Version ablegen");
  expect(response.status()).toBe(201);
  const { versionId } = await response.json();
  await expect(page.getByRole("heading", { name: "Im DMS abgelegt" })).toBeVisible();
  await expect(page.getByRole("main").getByText(versionId, { exact: true })).toBeVisible();
  const object = (await fake(page, "state")).objects.find(({ id }) => id === objectId);
  expect(object?.properties["42"]).toEqual(["4800"]);
  expect(object?.versions).toHaveLength(3);
});
