import { type Page, expect, test } from "@playwright/test";
import { fakeObjects, fakeRepoId, fakeSessions } from "../packages/adapter-dvelop/src/fake-dvelop";
import { invoice } from "./fixtures";
import { dvelopAppPath, dvelopUrl, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

type FakeState = {
  objects: { id: string; category: string; properties: Record<string, string[]>; versions: { id: string }[] }[];
  children: Record<string, string[]>;
};

const appUrl = `${fakeDvelopUrl}${dvelopAppPath}`;
test.use({ baseURL: `${appUrl}/` });
test.describe.configure({ mode: "serial" });

const createHeading = `Dokument in Kundenakte ${fakeObjects.folder} erstellen`;
const templates = `**/api/v1/dms/dvelop/${fakeRepoId}/objects/*/templates`;

function entry(docId: string, mode: "create" | "edit") {
  return `api/v1/dms/dvelop/client?${new URLSearchParams({ repoId: fakeRepoId, docId, mode })}`;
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
    page.waitForResponse(`${appUrl}/api/v1/dms/dvelop/${fakeRepoId}/documents`),
    page.getByRole("button", { name: button }).first().click(),
  ]);
  return response;
}

let outsideApp: string[] = [];

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.writer, url: fakeDvelopUrl }]);
  await fake(page, "reset");
  outsideApp = [];
  // WHY: a request at the gateway root may reach a different app.
  page.on("request", (request) => {
    const { origin, pathname, protocol } = new URL(request.url());
    const inApp = pathname === dvelopAppPath || pathname.startsWith(`${dvelopAppPath}/`);
    if (protocol === "http:" && origin === fakeDvelopUrl && !inApp && pathname !== "/identityprovider/login") {
      outsideApp.push(pathname);
    }
  });
});

test.afterEach(() => {
  expect(outsideApp).toEqual([]);
});

test("serves the registered app path and sends expired sessions to the d.velop login", async ({ context, page }) => {
  expect((await page.request.get(`${fakeDvelopUrl}/api/v1/templates`)).status()).toBe(404);

  const assets: number[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith(`${dvelopAppPath}/assets/`)) assets.push(response.status());
  });
  expect((await page.goto(appUrl))?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Neues Dokument erstellen" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Rechnung/ })).toBeVisible();
  expect(assets).not.toHaveLength(0);
  expect(assets.filter((status) => status !== 200)).toEqual([]);

  await context.clearCookies();
  expect((await page.request.get("api/v1/templates")).status()).toBe(401);
  await context.addCookies([{ name: "AuthSessionId", value: "expired", url: fakeDvelopUrl }]);
  await page.goto(entry(fakeObjects.folder, "create"));
  await expect(page).toHaveURL(
    `${fakeDvelopUrl}/identityprovider/login?redirect=${encodeURIComponent(`${dvelopAppPath}/${entry(fakeObjects.folder, "create")}`)}`,
  );
  await expect(page.getByRole("heading", { name: "d.velop Anmeldung" })).toBeVisible();

  const stripped = await page.request.get(`${dvelopUrl}/${entry(fakeObjects.folder, "create")}`, {
    headers: { Cookie: `AuthSessionId=${fakeSessions.writer}` },
    maxRedirects: 0,
  });
  expect(stripped.status()).toBe(302);
  expect(stripped.headers().location).toBe(
    `${dvelopAppPath}/dms/dvelop?${new URLSearchParams({ repoId: fakeRepoId, docId: fakeObjects.folder, mode: "create" })}`,
  );
});

test("signs in with OIDC through the gateway app path", async ({ context, page }) => {
  await context.clearCookies();
  await page.goto(appUrl);
  await expect(page).toHaveURL(`${appUrl}/anmelden`);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  expect(await (await page.request.get("api/v1/me")).json()).toMatchObject({ sessionSource: "oidc" });
});

test("creates an invoice from the customer file in the chosen target category", async ({ page }) => {
  await page.goto(entry(fakeObjects.folder, "create"));
  await expect(page).toHaveURL((url) => url.origin === fakeDvelopUrl && url.pathname === `${dvelopAppPath}/dms/dvelop`);
  await expect(page.getByRole("banner").getByText("Wim Writer")).toBeVisible();
  await page.getByRole("button", { name: /^Benutzermenü/ }).click();
  await expect(page.getByRole("menuitem", { name: "Zurück zu d.velop" })).toHaveAttribute("href", "/");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: createHeading })).toBeVisible();
  await expect(page).toHaveTitle(`${createHeading} · NeoReport`);
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByText(/abgelegt als Schriftverkehr$/)).toBeVisible();
  await expect(page.getByText("KD-2026-0042")).toBeVisible();
  await capturePrMedia(page, "dvelop-erstellen-desktop");

  await page.getByRole("link", { name: "Weiter mit Ausgangsrechnung" }).click();
  await expect(page.getByText("Ablage in d.velop als Ausgangsrechnung")).toBeVisible();
  await expect(page.getByText("Rechnungsnummer: Bitte einen Wert angeben.")).toBeVisible();
  const preview = page.getByRole("region", { name: "Vorschauseite" });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview.getByRole("button", { name: / bearbeiten$/ }).first()).toBeVisible({ timeout: 30_000 });
  await fillInvoice(page, "RE-DV-1", "4711");
  const response = await storeVia(page, "In d.velop ablegen");
  expect(response.status()).toBe(201);
  const { objectId } = await response.json();

  await expect(page.getByRole("heading", { name: "Im DMS abgelegt" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Im DMS öffnen" })).toHaveAttribute(
    "href",
    `${fakeDvelopUrl}/dms/r/${fakeRepoId}/o2m/${objectId}`,
  );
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
    `vorlagen/demo/rechnung?${new URLSearchParams({ repoId: fakeRepoId, docId: fakeObjects.folder, bindingId: "rechnung-ausgang" })}`,
  );
  await fillInvoice(page, "RE-DV-2", "4712");
  const response = await storeVia(page, "In d.velop ablegen");
  expect(response.status()).toBe(201);
  const { objectId } = await response.json();
  await expect(page.getByText("Datei gespeichert, Aktenlink fehlgeschlagen")).toBeVisible();
  await expect(page.getByText("DMS d.velop")).toBeVisible();
  expect((await fake(page, "state")).children[fakeObjects.folder]).toEqual([]);
  await capturePrMedia(page, "fertig-dvelop");

  const link = `**/api/v1/dms/dvelop/*/objects/*/link`;
  await page.route(link, (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
  await page.getByRole("button", { name: "Aktenverknüpfung reparieren" }).click();
  await expect(page.getByText("Das Dokument oder die Akte gibt es in d.velop nicht mehr.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aktenverknüpfung reparieren" })).toBeFocused();
  await page.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByText("Das Dokument oder die Akte gibt es in d.velop nicht mehr.")).toBeHidden();
  await page.unroute(link);

  await fake(page, "fail-links", { enabled: false });
  await page.getByRole("button", { name: "Aktenverknüpfung reparieren" }).click();
  await expect(page.getByText("Mit der Akte verknüpft")).toBeVisible();
  await expect(page.getByText("Datei gespeichert, Aktenlink fehlgeschlagen")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Im DMS abgelegt" })).toBeFocused();
  const state = await fake(page, "state");
  expect(state.children[fakeObjects.folder]).toEqual([objectId]);
  expect(state.objects.filter(({ category }) => category === "RECH")).toHaveLength(2);
});

test("receives the confirmed receipt after a slow d.velop write", async ({ page }) => {
  await fake(page, "slow-write", { enabled: true });
  const response = await page.request.post(`api/v1/dms/dvelop/${fakeRepoId}/documents`, {
    data: {
      renderId: crypto.randomUUID(),
      contextDocId: fakeObjects.folder,
      templateRepoId: "demo",
      bindingId: "rechnung-ausgang",
      mode: "new",
      payload: { ...invoice, rechnung: { ...invoice.rechnung, kostenstelle: "4711" } },
    },
  });
  expect(response.status()).toBe(201);
  const { objectId } = await response.json();
  expect((await fake(page, "state")).children[fakeObjects.folder]).toEqual([objectId]);
});

test("re-edits a stored invoice as a new version and stops on a concurrent change", async ({ page }) => {
  const created = await page.request.post(`api/v1/dms/dvelop/${fakeRepoId}/documents`, {
    data: {
      contextDocId: fakeObjects.folder,
      templateRepoId: "demo",
      bindingId: "rechnung-ausgang",
      renderId: crypto.randomUUID(),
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
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung bearbeiten" })).toBeFocused();
  await expect(page).toHaveTitle("Rechnung bearbeiten · NeoReport");
  await page.getByRole("button", { name: "Eingaben bearbeiten" }).click();
  await expect(page.getByText(`Neue Version von Dokument ${objectId}`)).toBeVisible();
  await page.reload();
  await expect(page.getByText(`Neue Version von Dokument ${objectId}`)).toBeVisible();
  await page.getByLabel("Änderungsgrund").fill("Kostenstelle korrigiert");
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByLabel("Kostenstelle").locator("option:checked")).toHaveText("4711");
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

test("shows the loading view inside the shell, then focuses the heading", async ({ page }) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route(templates, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(entry(fakeObjects.folder, "create"));

  await expect(page.getByRole("status").filter({ hasText: "Angaben aus d.velop werden geladen…" })).toBeAttached();
  await expect(page.getByRole("main")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  release();

  await expect(page.getByRole("heading", { level: 1, name: createHeading })).toBeFocused();
});

test("explains d.velop notices with only the actions that help", async ({ page }) => {
  await page.goto(entry(fakeObjects.plainPdf, "edit"));
  await expect(page.getByRole("heading", { level: 1, name: "Kein NeoReport-Dokument" })).toBeFocused();
  await expect(page).toHaveTitle("Kein NeoReport-Dokument · NeoReport");
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link")).toHaveCount(0);

  await page.goto(entry("D999999999", "create"));
  await expect(page.getByRole("heading", { level: 1, name: "Objekt nicht gefunden" })).toBeFocused();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);

  await page.route(templates, (route) => route.fulfill({ status: 502, json: { error: "Bad gateway" } }));
  await page.goto(entry(fakeObjects.folder, "create"));
  await expect(page.getByRole("heading", { level: 1, name: "d.velop ist nicht erreichbar" })).toBeFocused();
  await expect(page.getByText("d.velop hat nicht geantwortet. Versuch es gleich noch einmal.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Dokument erstellen" })).toHaveAttribute("aria-current", "page");
  await capturePrMedia(page, "dvelop-hinweis");

  await page.unroute(templates);
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: createHeading })).toBeFocused();
  await expect(page.getByRole("radio", { name: /^Ausgangsrechnung/ })).toBeChecked();
  await expect(page.getByRole("link", { name: "Weiter mit Ausgangsrechnung" })).toBeVisible();
});

test("explains a customer file without a matching target", async ({ page }) => {
  await page.route(templates, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), templates: [] } });
  });
  await page.goto(entry(fakeObjects.folder, "create"));

  await expect(page.getByText("Keine Ablage eingerichtet", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Für die Kategorie Kundenakte ist in NeoReport keine Ablage eingerichtet."),
  ).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Weiter mit/ })).toHaveCount(0);
});

test("explains an expired d.velop session on the completion page", async ({ context, page }) => {
  const render = await page.request.post("api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(render.status()).toBe(200);
  await page.goto(`fertig/${render.headers()["x-render-id"]}`);
  await expect(page.getByRole("heading", { name: "PDF erzeugt" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Zur Startseite" }).click();
  await expect(page.getByRole("heading", { name: "Neues Dokument erstellen" })).toBeVisible();

  await context.clearCookies();
  await page.goBack();

  await expect(page.getByRole("heading", { level: 1, name: "d.velop-Sitzung abgelaufen" })).toBeVisible();
  await expect(page.getByText("Deine d.velop-Sitzung ist abgelaufen. Melde dich in d.velop neu an.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Zurück zu d.velop" })).toHaveAttribute("href", "/");
});

test("downloads single and batch PDFs through the d.velop gateway", async ({ page }) => {
  const render = await page.request.post("api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(render.status()).toBe(200);
  const renderId = render.headers()["x-render-id"];
  await page.goto(`fertig/${renderId}`);
  await expect(page.getByRole("link", { name: "Herunterladen" })).toHaveAttribute(
    "href",
    `${dvelopAppPath}/api/v1/renders/${renderId}/pdf`,
  );

  await page.getByRole("link", { name: "Serienbrief", exact: true }).click();
  await page.getByLabel("Vorlage", { exact: true }).selectOption("demo/rechnung");
  await expect(page.getByRole("radio", { name: /im DMS ablegen/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Beispieldaten einfügen" }).click();
  await expect(page.getByLabel("Empfänger als JSON-Array")).not.toHaveValue("");
  await page.getByRole("button", { name: "Serienbrief starten" }).click();

  const download = page.getByRole("link", { name: "PDF herunterladen" }).first();
  await expect(download).toHaveAttribute("href", new RegExp(`^${dvelopAppPath}/api/v1/batches/.+/pdf$`), {
    timeout: 15_000,
  });
  const pdf = await page.request.get((await download.getAttribute("href")) ?? "");
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await capturePrMedia(page, "dvelop-serienbrief-download");
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("keeps the origin bar on one line and the page within the viewport", async ({ page }) => {
    await page.goto(entry(fakeObjects.folder, "create"));
    await expect(page.getByRole("heading", { level: 1, name: createHeading })).toBeFocused();

    const origin = await page.getByRole("list", { name: "Herkunft in d.velop" }).locator("..").boundingBox();
    expect(origin?.height).toBeLessThan(44);
    await expect(page.getByRole("link", { name: "Erstellen", exact: true })).toHaveAttribute("aria-current", "page");
    expect((await page.getByRole("link", { name: "Weiter mit Ausgangsrechnung" }).boundingBox())?.height).toBe(44);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    await capturePrMedia(page, "dvelop-erstellen-mobile");
  });
});
