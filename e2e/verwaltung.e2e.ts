import { type BrowserContext, type Page, type Route, expect, test } from "@playwright/test";
import { fakeRepoId, fakeSessions, fakeObjects, fakeGroups } from "../packages/adapter-dvelop/src/fake-dvelop";
import { demoSource } from "../apps/api/src/test-source";
import { invoice } from "./fixtures";
import { dvelopAppPath, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

const dmsCookie = (value: string) => ({ name: "AuthSessionId", value, url: fakeDvelopUrl });

async function signInAdmin(context: BrowserContext) {
  await context.addCookies(JSON.parse(process.env.E2E_ADMIN_COOKIES!));
}

test("requires OIDC before a linked d.velop administrator can open administration", async ({ context, page }) => {
  await context.addCookies([dmsCookie(fakeSessions.admin)]);
  await page.goto(adminBase + "/");
  await page.getByRole("button", { name: /Benutzermenü/ }).click();
  await page.getByRole("menuitem", { name: "Mit Organisationskonto anmelden" }).click({ timeout: 5000 });
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("link", { name: "Verwaltung", exact: true })).toBeVisible();
  expect((await page.request.get(adminApi + "/groups")).status()).toBe(200);
});

test("restricts the real template administration to admins and syncs the configured repository", async ({
  context,
  page,
}) => {
  const adminUrl = `${fakeDvelopUrl}${dvelopAppPath}/verwaltung`;
  const templatesApi = `${fakeDvelopUrl}${dvelopAppPath}/api/v1/admin/templates`;
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.writer, url: fakeDvelopUrl }]);
  expect((await page.request.get(templatesApi)).status()).toBe(403);
  expect((await page.request.post(`${templatesApi}/demo/sync`)).status()).toBe(403);
  await page.goto(adminUrl);
  await expect(page.getByRole("heading", { name: "Neues Dokument erstellen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Verwaltung", exact: true })).toHaveCount(0);

  await context.addCookies([dmsCookie(fakeSessions.admin)]);
  expect((await page.request.get(templatesApi)).status()).toBe(403);
  await signInAdmin(context);
  const foreign = await page.request.post(`${templatesApi}/demo/sync`, {
    headers: { Origin: "https://elsewhere.example" },
  });
  expect(foreign.status()).toBe(403);
  await page.goto(adminUrl);

  await expect(page).toHaveURL(`${adminUrl}/vorlagen`);
  await expect(page).toHaveTitle("Vorlagen & Repositories · NeoReport");
  const [before] = await (await page.request.get(templatesApi)).json();
  await page.evaluate(`new MutationObserver(() => {
    if (document.querySelector("[data-slot=skeleton], [aria-busy=true]")) document.body.dataset.flicker = "true";
  }).observe(document.body, { childList: true, subtree: true, attributes: true })`);
  const synced = page.waitForResponse(`${templatesApi}/demo/sync`);
  await page.getByRole("button", { name: "Synchronisieren" }).click();
  const after = await (await synced).json();
  expect(after.commitSha).toBe(before.commitSha);
  expect(after.loadedAt > before.loadedAt).toBe(true);
  await expect(page.getByText("Vorlagen synchronisiert")).toBeVisible();
  await expect(page.getByText(`Demo · ${after.commitSha.slice(0, 7)}`)).toBeVisible();
  await expect(page.getByText(after.commitSha.slice(0, 7)).first()).toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-flicker");
  await page.getByLabel("d.velop-Repository-ID").fill(fakeRepoId);
  const [diagnosis] = await Promise.all([
    page.waitForResponse(`${fakeDvelopUrl}${dvelopAppPath}/api/v1/admin/dvelop/${fakeRepoId}/installation-test`),
    page.getByRole("button", { name: "Installation prüfen" }).click(),
  ]);
  expect(diagnosis.status()).toBe(200);
  await expect(page.getByText(/Kontextaktion/)).toHaveCount(0);

  const rows = page.getByRole("table", { name: "Vorlagen" }).locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  await capturePrMedia(page, "verwaltung-vorlagen");

  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("rechnung");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Rechnung");
});

const adminBase = fakeDvelopUrl + dvelopAppPath;
const adminApi = adminBase + "/api/v1/admin";

const repository = {
  id: "demo",
  name: "Demo",
  locked: true,
  branch: "main",
  commitSha: "efe612a8c0d94b6f2e1a7c35b9d04f81e6a2c7d3",
  loadedAt: "2026-12-12T08:14:03.000Z",
  typstVersion: "0.14.2",
  templates: [
    {
      templateRepoId: "demo",
      repositoryName: "Demo",
      id: "rechnung",
      title: "Rechnung",
      description: "Rechnung mit Positionen und Steuer.",
    },
    {
      templateRepoId: "demo",
      repositoryName: "Demo",
      id: "geschaeftsbrief",
      title: "Geschäftsbrief",
      description: "Brief nach DIN 5008.",
    },
    {
      templateRepoId: "demo",
      repositoryName: "Demo",
      id: "arbeitszeugnis",
      title: "Arbeitszeugnis",
      description: "Qualifiziertes Arbeitszeugnis.",
    },
  ],
};

async function openTemplateAdmin(page: Page, context: BrowserContext, templates: (route: Route) => unknown) {
  await page.route(adminApi + "/templates", templates);
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/vorlagen");
}

test.describe.parallel("mocked template views", () => {
  test("lays out the template administration and searches from the first page", async ({ context, page }) => {
    const templates = Array.from({ length: 25 }, (_, index) => ({
      templateRepoId: "demo",
      repositoryName: "Demo",
      id: `vorlage-${index + 1}`,
      title: `Vorlage ${String(index + 1).padStart(2, "0")}`,
      description: `Beschreibung ${index + 1}`,
    })).toReversed();
    await openTemplateAdmin(page, context, (route) => route.fulfill({ json: [{ ...repository, templates }] }));

    await expect(page.getByRole("heading", { level: 1, name: "Vorlagen & Repositories" })).toBeFocused();
    await expect(page.getByText("Per Environment festgelegt", { exact: false })).toBeVisible();
    await expect(page.getByRole("main")).toHaveCount(1);
    const active = page
      .getByRole("navigation", { name: "Verwaltung" })
      .getByRole("link", { name: "Vorlagen & Repositories" });
    await expect(active).toHaveAttribute("aria-current", "page");
    await expect(active).toHaveCSS("background-color", "rgb(124, 58, 237)");

    const table = page.getByRole("table", { name: "Vorlagen" });
    const rows = table.locator("tbody tr");
    await expect(table.getByRole("columnheader", { name: "Vorlage" })).toHaveAttribute("aria-sort", "ascending");
    await expect(table.getByRole("columnheader", { name: "Beschreibung" }).getByRole("button")).toHaveCount(0);
    await expect(rows.first()).toContainText("Vorlage 01");

    const next = page.getByRole("button", { name: "Weiter" });
    await next.click();
    await next.click();
    await expect(page.getByText("21–25 von 25 Vorlagen")).toBeVisible();
    await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("Beschreibung 1");
    await expect(page.getByText("1–10 von 11 Vorlagen")).toBeVisible();
    await expect(rows.first()).toContainText("Vorlage 01");
  });

  test("keeps focus while syncing and explains failed syncs", async ({ context, page }) => {
    let current: object = repository;
    await openTemplateAdmin(page, context, (route) => route.fulfill({ json: [current] }));
    const held = Promise.withResolvers<void>();
    let abort = false;
    await page.route(adminApi + "/templates/demo/sync", async (route) => {
      if (abort) return route.abort();
      await held.promise;
      const { id, name, locked, branch } = repository;
      const error = "Unknown group personal in templates/vertraege/access.json";
      current = { id, name, locked, branch, error, templates: [] };
      await route.fulfill({ status: 502, json: { error: "Git synchronization failed" } });
    });

    await page.getByRole("button", { name: "Synchronisieren" }).click();
    await expect(page.getByRole("button", { name: "Wird synchronisiert…" })).toBeFocused();
    held.resolve();
    await expect(page.getByText("Vorlagen konnten nicht synchronisiert werden")).toBeVisible();
    await expect(
      page.getByText("Das Repository ist nicht erreichbar oder enthält einen Fehler.", { exact: false }),
    ).toBeVisible();
    await expect(page.getByText("Unknown group personal in templates/vertraege/access.json")).toBeVisible();
    await capturePrMedia(page, "verwaltung-fehlergrund");
    await expect(page.getByRole("button", { name: "Synchronisieren" })).toBeFocused();

    await page.reload();
    abort = true;
    await page.getByRole("button", { name: "Synchronisieren" }).click();
    await expect(page.getByText("NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.")).toBeVisible();
  });

  test("explains failed installation tests and marks binding problems", async ({ context, page }) => {
    let status = 404;
    await page.route(adminApi + "/dvelop/*/installation-test", (route) =>
      status === 200
        ? route.fulfill({
            json: {
              repository: { id: fakeRepoId, name: "Kundenarchiv" },
              sourceId: `${fakeRepoId}/source`,
              categories: 3,
              extensions: ["neoreport-rechnung"],
              bindings: [
                {
                  bindingId: "rechnung-ausgang",
                  templateRepoId: "demo",
                  templateId: "rechnung",
                  problems: [],
                  unmapped: [],
                },
                {
                  bindingId: "rechnung-kopie",
                  templateRepoId: "demo",
                  templateId: "rechnung",
                  problems: ["Kostenstelle ist nicht zugeordnet"],
                  unmapped: [],
                },
              ],
            },
          })
        : route.fulfill({ status, json: { error: "failed" } }),
    );
    await openTemplateAdmin(page, context, (route) => route.fulfill({ json: [repository] }));
    const repoId = page.getByLabel("d.velop-Repository-ID");
    const submit = page.getByRole("button", { name: "Installation prüfen" });
    await repoId.fill(fakeRepoId);

    await submit.click();
    await expect(page.getByText("d.velop-Installationstest fehlgeschlagen")).toBeVisible();
    await expect(
      page.getByText("Das Repository gibt es nicht, oder d.velop ist nicht eingerichtet.", { exact: false }),
    ).toBeVisible();
    await page.reload();
    status = 502;
    await repoId.fill(fakeRepoId);
    await repoId.press("Enter");
    await expect(
      page.getByText("d.velop hat nicht geantwortet. Prüfe deine d.velop-Sitzung", { exact: false }),
    ).toBeVisible();
    await expect(repoId).toBeFocused();

    await page.reload();
    status = 200;
    await repoId.fill(fakeRepoId);
    await submit.click();
    const result = page.getByRole("status").filter({ hasText: "Kundenarchiv" });
    await expect(result).toContainText("Zuordnung geprüft");
    await expect(result.getByText("Kostenstelle ist nicht zugeordnet")).toHaveClass(/text-destructive/);
    await expect(page.getByText("neoreport-rechnung")).toHaveCount(0);
    await capturePrMedia(page, "verwaltung-vorlagen-dvelop");
  });

  test("shows loading and loader errors next to the administration navigation", async ({ context, page }) => {
    const held = Promise.withResolvers<void>();
    let fail: "503" | "abort" = "503";
    await openTemplateAdmin(page, context, async (route) => {
      await held.promise;
      return fail === "abort" ? route.abort() : route.fulfill({ status: 503, json: { error: "unavailable" } });
    });
    const nav = page.getByRole("navigation", { name: "Verwaltung" });
    await expect(page.getByRole("status").filter({ hasText: "Vorlagenstand wird geladen…" })).toBeAttached();
    await expect(nav.getByRole("link", { name: "Vorlagen & Repositories" })).toHaveAttribute("aria-current", "page");

    held.resolve();
    await expect(page.getByRole("heading", { level: 1, name: "Das hat nicht geklappt" })).toBeFocused();
    await expect(page.getByText("Der Vorlagenstand konnte nicht geladen werden.", { exact: false })).toBeVisible();
    await expect(nav).toBeVisible();
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("main").getByRole("button")).toHaveText(["Erneut versuchen"]);
    await expect(page.getByRole("main").getByRole("link", { name: "Zur Startseite" })).toHaveCount(0);
    await capturePrMedia(page, "verwaltung-vorlagen-fehler");

    fail = "abort";
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(page.getByText("Der Vorlagenstand konnte nicht geladen werden.", { exact: false })).toBeVisible();
  });
});

test.describe("mobile", () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("selects an inherited folder and edits its local permissions on mobile", async ({ context, page }) => {
    await signInAdmin(context);
    await page.goto(adminBase + "/verwaltung/gruppen");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Ordner wählen").tap();
    await page.getByLabel("Pfad suchen").fill("Rechnung");
    await button("demo/templates/rechnung").tap();
    await expect(page.getByLabel("Pfad suchen")).toBeHidden();
    await button("Hier anpassen").tap();
    const edit = page.getByRole("checkbox", { name: "Bearbeiten für E2E" });
    await edit.tap();
    await expect(edit).not.toBeChecked();
    await expect(page.getByText(/Entfällt · .*Wim Writer/)).toBeVisible();
    expect(await page.locator("html").evaluate((root) => root.scrollWidth <= root.clientWidth)).toBe(true);
    if (process.env.CAPTURE_PR_MEDIA === "1") {
      await page.setViewportSize(
        await page.evaluate(() => ({ width: innerWidth, height: document.documentElement.scrollHeight })),
      );
      await capturePrMedia(page, "freigaben-mobil");
    }
  });

  test("keeps the access administration usable on a touch viewport", async ({ context, page }) => {
    await openAccessAdmin(page, context);
    const copy = page.getByRole("button", { name: "MCP-Adresse kopieren" });
    await expect(copy).toHaveCSS("width", "44px");
    await expect(copy).toHaveCSS("height", "44px");
    await expect(copy).toHaveCSS("transition-duration", "0s");
    const nav = page.getByRole("navigation", { name: "Verwaltung" });
    await expect(nav.getByRole("link", { name: "Zugänge" })).toHaveAttribute("aria-current", "page");
    async function openAndCancel(label: string, action: string) {
      const table = page.getByRole("table", { name: label });
      expect(
        await table.evaluate((element) => element.parentElement!.scrollWidth > element.parentElement!.clientWidth),
      ).toBe(true);
      await table.getByRole("button", { name: action }).first().tap();
      const dialog = page.getByRole("alertdialog");
      const cancel = dialog.getByRole("button", { name: "Zurück" });
      await expect(cancel).toHaveCSS("height", "44px");
      await cancel.tap();
      await expect(dialog).toHaveCount(0);
    }
    await openAndCancel("API-Schlüssel", "Widerrufen");
    await openAndCancel("MCP-Freigaben", "Zugriff entziehen");
    await page.getByRole("button", { name: "Schlüssel erstellen" }).tap();
    await expect(page.getByLabel("Wofür ist der Schlüssel?")).toBeFocused();
    expect(await page.locator("html").evaluate((root) => root.scrollWidth <= root.clientWidth)).toBe(true);
  });

  test("keeps the template administration inside the viewport", async ({ context, page }) => {
    let fail = false;
    await openTemplateAdmin(page, context, (route) =>
      fail ? route.fulfill({ status: 503, json: { error: "unavailable" } }) : route.fulfill({ json: [repository] }),
    );
    const table = page.getByRole("table", { name: "Vorlagen" });
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("button", { name: "Synchronisieren" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Synchronisieren" })).toBeInViewport();
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);

    fail = true;
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Das hat nicht geklappt" })).toBeVisible();
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
  });

  test("keeps the batch list and its sheet inside the viewport", async ({ context, page }) => {
    await openBatchAdmin(page, context, (route) => route.fulfill({ json: batchDetail() }));
    const table = page.getByRole("table", { name: "Aufträge" });
    await expect(table.locator("tbody tr")).toHaveCount(10);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    expect(await table.evaluate((element) => element.parentElement!.scrollWidth > 390)).toBe(true);

    const link = table.getByRole("link").first();
    const linkBounds = await link.boundingBox();
    expect(linkBounds?.width).toBeGreaterThanOrEqual(44);
    expect(linkBounds?.height).toBeGreaterThanOrEqual(44);
    await link.click();
    const sheet = page.getByRole("dialog", { name: "Auftrag Rechnung" });
    await expect(sheet.getByRole("table", { name: "Auftragsvorgänge" })).toBeVisible();
    expect((await sheet.boundingBox())?.width).toBe(390);
    expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await Promise.all(
      ["Auftrag abbrechen", "Jetzt erneut versuchen", "Schließen"].map(async (name) => {
        const action = sheet.getByRole("button", { name });
        await expect(action).toBeInViewport();
        const bounds = await action.boundingBox();
        expect(bounds?.width).toBeGreaterThanOrEqual(44);
        expect(bounds?.height).toBeGreaterThanOrEqual(44);
        await expect(action).toHaveCSS("transition-duration", "0s");
      }),
    );
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
  });
});

test("manages a writer's real batch without exposing recipient documents", async ({ context, page, playwright }) => {
  const writer = await playwright.request.newContext({
    extraHTTPHeaders: { Cookie: "AuthSessionId=" + fakeSessions.writer },
  });
  const queued = await writer.post(adminBase + "/api/v1/batches", {
    data: {
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "download",
      items: Array.from({ length: 60 }, () => ({ payload: invoice, fileName: "vertraulich.pdf" })),
    },
  });
  expect(queued.status()).toBe(202);
  const { batchId, items } = await queued.json();
  expect((await writer.get(adminApi + "/batches")).status()).toBe(403);
  await writer.dispose();

  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/auftraege?auftrag=" + batchId);
  await expect(page.getByRole("table", { name: "Auftragsvorgänge" })).toBeVisible();
  await expect(page.getByText("vertraulich.pdf")).toHaveCount(0);

  const firstPdf = adminBase + "/api/v1/batches/" + batchId + "/items/" + items[0].id + "/pdf";
  expect((await page.request.get(firstPdf)).status()).toBe(404);

  await page.getByRole("button", { name: "Auftrag abbrechen" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByText(/bereits übernommene vorgänge/i)).toBeVisible();
  await confirm.getByRole("button", { name: "Auftrag abbrechen" }).click();
  await expect(page.getByText("Wartende Vorgänge abgebrochen")).toBeVisible();
  await expect(page.getByText(/^(?:1 Vorgang wurde|\d+ Vorgänge wurden) abgebrochen\.$/)).toBeInViewport();
  await expectToastOnTop(page);
  const batch = await (await page.request.get(adminApi + "/batches/" + batchId)).json();
  expect(batch.cancelled).toBeGreaterThan(0);
  expect(batch.items[0]).not.toHaveProperty("fileName");
  await capturePrMedia(page, "verwaltung-auftraege");
});

test("keeps status filter matches visible after paging to the end of the batch list", async ({ context, page }) => {
  const batches = Array.from({ length: 23 }, (_, index) => ({
    batchId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    templateRepoId: "demo",
    templateId: index < 2 ? "brief" : "rechnung",
    target: "download",
    total: 2,
    pending: 0,
    succeeded: index < 2 ? 1 : 2,
    failed: index < 2 ? 1 : 0,
    cancelled: 0,
    createdAt: new Date(Date.now() - index * 60_000).toISOString(),
  }));
  await page.route(adminApi + "/batches", (route) => route.fulfill({ json: batches }));
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/auftraege");
  const next = page.getByRole("button", { name: "Weiter" });
  await next.click();
  await next.click();
  await expect(page.getByText("21–23 von 23 Aufträgen")).toBeVisible();

  const filter = page.getByLabel("Nach Status filtern");
  await filter.selectOption("fehlgeschlagen");
  const rows = page.getByRole("table", { name: "Aufträge" }).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Fehlgeschlagen");

  await filter.selectOption("");
  await next.click();
  await next.click();
  await expect(page.getByText("21–23 von 23 Aufträgen")).toBeVisible();
  await filter.selectOption("abgeschlossen");
  await expect(page.getByText("1–10 von 21 Aufträgen")).toBeVisible();
  await expect(page).toHaveURL(/status=abgeschlossen/);
});

const batchIds = Array.from({ length: 12 }, (_, index) => `3f2a9c1e-4c1e-4d1e-9c2b-${String(index).padStart(12, "0")}`);
const runningId = batchIds[0]!;
const adminBatches = batchIds.map((batchId, index) => ({
  batchId,
  templateRepoId: "demo",
  templateId: index % 3 === 2 ? "arbeitszeugnis" : "rechnung",
  target: index % 4 === 1 ? "create" : "download",
  dms: index % 4 === 1 ? "paperless" : null,
  total: 40,
  pending: index === 0 ? 28 : 0,
  succeeded: index === 0 ? 11 : index === 3 ? 38 : 40,
  failed: index === 0 || index === 3 ? 1 : 0,
  cancelled: index === 3 ? 1 : 0,
  createdAt: new Date(Date.UTC(2026, 11, 12 - index, 9)).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 11, 12 - index, 10)).toISOString(),
}));

function batchDetail(changes: Partial<(typeof adminBatches)[number]> = {}) {
  return {
    ...adminBatches[0],
    ...changes,
    items: Array.from({ length: 40 }, (_, index) => ({
      id: `7a9c1e3d-5f6a-4b0c-8e4f-${String(index).padStart(12, "0")}`,
      status: index < 11 ? "succeeded" : index === 11 ? "failed" : changes.pending === 0 ? "cancelled" : "pending",
      createdAt: "2026-12-12T08:12:40.000Z",
      updatedAt: new Date(Date.UTC(2026, 11, 12, 8, 13, index)).toISOString(),
    })),
  };
}

async function openBatchAdmin(
  page: Page,
  context: BrowserContext,
  detail: (route: Route) => unknown,
  search = "",
  list: (route: Route) => unknown = (route) => route.fulfill({ json: adminBatches }),
) {
  await page.route(adminApi + "/batches", list);
  await page.route(adminApi + "/batches/*", detail);
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/auftraege" + search);
}

// WHY: a trial click fails when another layer such as the sheet covers the toast
async function expectToastOnTop(page: Page) {
  await page.locator("[data-slot=toast]").first().click({ trial: true, timeout: 2000 });
}

test.describe.parallel("mocked batch views", () => {
  test("lays out, searches and sorts the batch list", async ({ context, page }) => {
    await openBatchAdmin(page, context, (route) => route.fulfill({ json: batchDetail() }));

    await expect(page).toHaveTitle("Aufträge · NeoReport");
    await expect(page.getByRole("heading", { level: 1, name: "Aufträge" })).toBeFocused();
    await expect(page.getByText("Serienbriefe aller Konten.", { exact: false })).toBeVisible();
    const table = page.getByRole("table", { name: "Aufträge" });
    const rows = table.locator("tbody tr");
    await expect(table.getByRole("columnheader", { name: "Erstellt" })).toHaveAttribute("aria-sort", "descending");
    await expect(table.getByRole("columnheader", { name: "Ziel" })).toBeVisible();
    await expect(rows.first()).toContainText("PDF-Dateien");
    await expect(rows.nth(1)).toContainText("DMS");
    await expect(rows.first()).toContainText("12 von 40 · 1 fehlgeschlagen");
    await expect(table.getByRole("link", { name: "Rechnung · Demo", exact: true }).first()).toBeVisible();
    await expect(table.getByRole("link", { name: "Arbeitszeugnis · Demo", exact: true }).first()).toBeVisible();
    await expect(table.getByRole("link", { name: /rechnung$/ })).toHaveCount(0);
    await expect(page.getByText("1–10 von 12 Aufträgen")).toBeVisible();
    await capturePrMedia(page, "verwaltung-auftraege-liste");

    await table.getByRole("button", { name: "Status" }).click();
    await expect(rows.first()).toContainText("Läuft");
    await expect(rows.nth(1)).toContainText("Fehlgeschlagen");

    await page.getByRole("searchbox", { name: "Aufträge durchsuchen" }).fill(batchIds[3]!);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(batchIds[3]!);
    await page.getByRole("searchbox", { name: "Aufträge durchsuchen" }).fill("gibt es nicht");
    await expect(rows.first()).toHaveText("Kein Auftrag passt zur Suche.");
  });

  test("opens batch details in a sheet without reloading the list", async ({ context, page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const held = Promise.withResolvers<void>();
    const refreshedList = Promise.withResolvers<void>();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(message.text());
    });
    let listRequests = 0;
    await openBatchAdmin(
      page,
      context,
      async (route) => {
        await held.promise;
        await route.fulfill({ json: batchDetail() });
      },
      "",
      async (route) => {
        listRequests += 1;
        if (listRequests > 1) await refreshedList.promise;
        return route.fulfill({ json: adminBatches });
      },
    );
    // WHY: the modal sheet hides the list from the accessibility tree
    const list = page.getByRole("table", { name: "Aufträge", includeHidden: true });
    const link = list.getByRole("link").first();
    await link.click();
    const sheet = page.getByRole("dialog", { name: "Auftrag Rechnung" });
    await expect(sheet).toBeVisible({ timeout: 5000 });
    await expect(sheet).toHaveCSS("transition-duration", "0s");
    expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(sheet.getByRole("heading", { name: "Auftrag Rechnung" })).toBeFocused();
    await expect(sheet.getByRole("status")).toHaveText("Auftrag wird geladen…");
    await expect(sheet.getByText(runningId, { exact: true })).toBeVisible();
    await expect(list.locator("tbody tr").first()).toHaveAttribute("data-state", "selected");

    held.resolve();
    refreshedList.resolve();
    const items = sheet.getByRole("table", { name: "Auftragsvorgänge" });
    await expect(items.getByRole("columnheader", { name: "Letzte Änderung" })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    await expect(items.getByRole("columnheader", { name: "Vorgang" }).getByRole("button")).toHaveCount(0);
    await expect(sheet.getByText("11 fertig · 28 ausstehend · 1 fehlgeschlagen · 0 abgebrochen")).toBeVisible();
    await expect(items.locator("tbody tr").first().locator("[data-slot=badge]")).toHaveText("Ausstehend");
    await expect(sheet.getByText("1–10 von 40 Vorgängen")).toBeVisible();

    await page.evaluate(`new MutationObserver(() => {
    if (document.querySelector("[data-slot=sheet-content] [data-slot=skeleton]")) document.body.dataset.flicker = "true";
  }).observe(document.body, { childList: true, subtree: true })`);
    const polled = listRequests;
    await expect.poll(() => listRequests, { timeout: 10_000 }).toBeGreaterThan(polled + 1);
    await expect(page.locator("body")).not.toHaveAttribute("data-flicker");

    const search = sheet.getByRole("searchbox", { name: "Auftragsvorgänge durchsuchen" });
    await search.fill("000000000011");
    await expect(items.locator("tbody tr")).toHaveCount(1);
    await expect(items.locator("tbody tr").first()).toContainText("Fehlgeschlagen");

    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page).not.toHaveURL(/auftrag=/);
    await expect(link).toBeFocused();
    await expect(link).toHaveCSS("outline-width", "2px");
    await expect(link).toHaveCSS("outline-offset", "2px");
    expect(pageErrors).toEqual([]);
  });

  test("shows failed batch details inside the sheet", async ({ context, page }) => {
    let response: "404" | "503" | "abort" = "404";
    await openBatchAdmin(
      page,
      context,
      (route) =>
        response === "abort" ? route.abort() : route.fulfill({ status: Number(response), json: { error: "failed" } }),
      "?auftrag=" + runningId,
    );
    const sheet = page.getByRole("dialog", { name: "Auftrag Rechnung" });
    await expect(sheet.getByText("Auftrag nicht gefunden")).toBeVisible();
    await expect(sheet.getByText("Diesen Auftrag gibt es nicht mehr.")).toBeVisible();

    const expectError = async () => {
      await expect(sheet.getByText("Der Auftrag konnte nicht geladen werden.", { exact: false })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Aufträge", includeHidden: true }).locator("tbody tr")).toHaveCount(
        10,
      );
    };
    response = "503";
    await page.reload();
    await expectError();
    response = "abort";
    await page.reload();
    await expectError();
  });

  test("keeps focus while changing a batch and explains failures", async ({ context, page }) => {
    let cancelled = false;
    await openBatchAdmin(
      page,
      context,
      (route) => route.fulfill({ json: cancelled ? batchDetail({ pending: 0, cancelled: 28 }) : batchDetail() }),
      "?auftrag=" + runningId,
    );
    const held = Promise.withResolvers<void>();
    let cancel: "hold" | "404" | "abort" = "hold";
    await page.route(adminApi + "/batches/*/cancel", async (route) => {
      if (cancel === "abort") return route.abort();
      if (cancel === "404") return route.fulfill({ status: 404, json: { error: "Unknown batch" } });
      await held.promise;
      cancelled = true;
      await route.fulfill({ status: 202, json: { batchId: runningId, cancelled: 28 } });
    });
    const retryResponse = Promise.withResolvers<void>();
    await page.route(adminApi + "/batches/*/retry", async (route) => {
      await retryResponse.promise;
      await route.fulfill({ status: 202, json: { batchId: runningId, retried: 29 } });
    });
    const sheet = page.getByRole("dialog", { name: "Auftrag Rechnung" });
    const confirmCancel = async () => {
      await sheet.getByRole("button", { name: "Auftrag abbrechen" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Auftrag abbrechen" }).click();
    };

    cancel = "404";
    await confirmCancel();
    await expect(page.getByText("Der Auftrag konnte nicht geändert werden")).toBeVisible();
    await expect(page.getByText("Diesen Auftrag gibt es nicht mehr.")).toBeVisible();
    await expectToastOnTop(page);
    await page.getByRole("button", { name: "Schließen" }).first().click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Auftrag abbrechen" })).toBeFocused();

    cancel = "abort";
    await confirmCancel();
    await expect(page.getByText("NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.")).toBeVisible();

    const retry = sheet.getByRole("button", { name: "Jetzt erneut versuchen" });
    const cancelTrigger = sheet.getByRole("button", { name: "Auftrag abbrechen" });
    await retry.click();
    await expect(sheet.getByRole("button", { name: "Wird eingereiht…" })).toBeFocused();
    await expect(cancelTrigger).toBeDisabled({ timeout: 5000 });
    retryResponse.resolve();
    await expect(page.getByText("29 Vorgänge wurden erneut eingereiht.")).toBeVisible();
    await expect(retry).toBeFocused();

    cancel = "hold";
    await sheet.getByRole("button", { name: "Auftrag abbrechen" }).click();
    await capturePrMedia(page, "verwaltung-auftraege-confirm");
    const back = page.getByRole("alertdialog").getByRole("button", { name: "Zurück" });
    await page.mouse.click(10, 450);
    await expect(back).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Auftrag abbrechen" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(back).toBeFocused();
    await page.getByRole("alertdialog").getByRole("button", { name: "Auftrag abbrechen" }).click();
    await expect(sheet.getByRole("button", { name: "Wird abgebrochen…" })).toBeFocused();
    held.resolve();
    await expect(page.getByText("28 Vorgänge wurden abgebrochen.")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Auftrag abbrechen" })).toHaveCount(0);
    await expect(sheet.getByRole("heading", { name: "Auftrag Rechnung" })).toBeFocused();
  });

  test("shows batch list loading and loader errors next to the navigation", async ({ context, page }) => {
    const held = Promise.withResolvers<void>();
    await openBatchAdmin(
      page,
      context,
      (route) => route.fulfill({ json: batchDetail() }),
      "",
      async (route) => {
        await held.promise;
        await route.abort();
      },
    );
    await expect(page.getByRole("status").filter({ hasText: "Aufträge werden geladen…" })).toBeAttached();
    await expect(
      page.getByRole("navigation", { name: "Verwaltung" }).getByRole("link", { name: "Aufträge" }),
    ).toHaveAttribute("aria-current", "page");

    held.resolve();
    await expect(page.getByRole("heading", { level: 1, name: "Das hat nicht geklappt" })).toBeFocused();
    await expect(page.getByText("Die Aufträge konnten nicht geladen werden.", { exact: false })).toBeVisible();
  });
});

test("shows persisted events and exports the active audit filters", async ({ context, page }) => {
  await signInAdmin(context);
  const sync = await page.request.post(adminApi + "/templates/demo/sync");
  expect(sync.ok()).toBe(true);
  const { commitSha } = await sync.json();
  await page.goto(adminBase + "/verwaltung/protokoll?zeitraum=alle");
  await page.getByLabel("Aktion").selectOption("repo.sync");
  const rows = page.getByRole("table", { name: "Protokolleinträge" }).locator("tbody tr");
  await expect(rows.first()).toContainText(commitSha);
  await expect(rows.first()).toContainText("Erfolgreich");
  await page.reload();
  await expect(rows.first()).toContainText("Vorlagen synchronisiert");

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Als CSV exportieren" }).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toBe("neoreport-protokoll.csv");
  expect(new URL(csv.url()).search).toBe("?action=repo.sync");
  await capturePrMedia(page, "verwaltung-protokoll");
});

test("explains the effective template permission and its Git revision in the audit log", async ({ context, page }) => {
  await signInAdmin(context);
  const catalog = await page.request.get(adminBase + "/api/v1/templates");
  expect(catalog.ok()).toBe(true);
  expect((await page.request.get(adminBase + "/api/v1/templates/demo/rechnung")).ok()).toBe(true);
  await page.goto(adminBase + "/verwaltung/protokoll?zeitraum=alle&aktion=template.access");
  await page.getByLabel("Aktion").selectOption("template.access");
  const table = page.getByRole("table", { name: "Protokolleinträge" });
  await expect(table.getByText("Liste · Nutzen").first()).toBeVisible();
  const row = table.locator("tbody tr").filter({ hasText: "demo/templates/rechnung" }).first();
  await row.getByText("Nutzen", { exact: true }).click();
  await expect(row).toContainText("access.json");
  await expect(row).toContainText(/Commit [0-9a-f]{40}/);
  await expect(row).toContainText("Manuell");
  await capturePrMedia(page, "vorlagenzugriff");
});

test.describe.parallel("mocked audit views", () => {
  test("keeps the audit log in server order and resets paging when filters change", async ({ context, page }) => {
    await signInAdmin(context);
    const entries = Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      createdAt: new Date(Date.UTC(2026, 11, 12, 9, 14 - index)).toISOString(),
      actorId: index === 0 ? null : "oidc-subject-".repeat(12),
      action: "repo.sync",
      objectId: "template-object-".repeat(12),
      channel: "webhook",
      outcome: index === 0 ? "failed" : "succeeded",
    }));
    await page.route(/\/api\/v1\/admin\/audit\?/, async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("q") === "42") await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ json: { entries: query.has("q") ? [] : entries, total: query.has("q") ? 0 : 42 } });
    });
    await page.goto(adminBase + "/verwaltung/protokoll?zeitraum=alle");
    const nav = page.getByRole("navigation", { name: "Verwaltung" });
    await expect(nav.getByRole("link", { name: "Protokoll" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Protokoll", level: 1 })).toBeFocused();
    await expect(page).toHaveTitle("Protokoll · NeoReport");

    const table = page.getByRole("table", { name: "Protokolleinträge" });
    const time = table.locator("time").first();
    await expect(table.getByRole("columnheader", { name: "Zeit" })).toHaveAttribute("aria-sort", "descending");
    await expect(table.getByRole("button")).toHaveCount(0);
    await expect(time).toHaveAttribute("datetime", entries[0]!.createdAt);
    await expect(time).toHaveAttribute("title", await time.innerText());
    await expect(table.getByRole("cell", { name: "–", exact: true })).toBeVisible();
    await expect(table.getByText("Fehlgeschlagen", { exact: true })).toBeVisible();
    await expect(table.getByText("Erfolgreich", { exact: true })).toHaveCount(9);

    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByText("11–20 von 42 Einträgen")).toBeVisible();
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith("/admin/audit") && url.searchParams.get("channel") === "webhook";
    });
    await page.getByLabel("Zugang").selectOption("webhook");
    expect(new URL((await filtered).url()).searchParams.get("offset")).toBe("0");
    await expect(page.getByText("1–10 von 42 Einträgen")).toBeVisible();

    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByText("11–20 von 42 Einträgen")).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Suche" });
    await search.pressSequentially("42");
    await expect(table.getByText("Keine Einträge für diese Filter.")).toBeVisible();
    await expect(search).toHaveValue("42");
    await expect(search).toBeFocused();
    await expect(page.getByRole("button", { name: "Weiter" })).toHaveCount(0);
    const exportLink = page.getByRole("link", { name: "Als CSV exportieren" });
    await expect(exportLink).toHaveAttribute("href", /\/admin\/audit\.csv\?q=42&channel=webhook$/);
  });

  test("shows audit loading and recoverable loader errors next to the navigation", async ({ context, page }) => {
    await signInAdmin(context);
    const held = Promise.withResolvers<void>();
    const audit = /\/api\/v1\/admin\/audit\?/;
    await page.route(audit, async (route) => {
      await held.promise;
      await route.abort();
    });
    await page.goto(adminBase + "/verwaltung/protokoll");
    await expect(page.getByRole("status").filter({ hasText: "Protokoll wird geladen…" })).toBeAttached();
    await expect(
      page.getByRole("navigation", { name: "Verwaltung" }).getByRole("link", { name: "Protokoll" }),
    ).toHaveAttribute("aria-current", "page");

    held.resolve();
    await expect(page.getByRole("heading", { name: "Das hat nicht geklappt", level: 1 })).toBeFocused();
    await expect(
      page.getByText("Das Protokoll konnte nicht geladen werden. Prüfe deine Verbindung und versuch es noch einmal."),
    ).toBeVisible();
    await page.unroute(audit);
    await page.route(audit, (route) => route.fulfill({ json: { entries: [], total: 0 } }));
    await page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(page.getByRole("heading", { name: "Protokoll", level: 1 })).toBeFocused();
    await expect(page.getByText("Keine Einträge für diese Filter.")).toBeVisible();
  });
});

const keyFixtures = [
  {
    id: "batch-key",
    name: "Massendruck",
    start: "Zr81x",
    scope: "batch",
    createdAt: "2026-12-03T14:22:10Z",
    lastUsedAt: null,
  },
  {
    id: "render-key",
    name: "Fachverfahren Rechnung",
    start: "k7Qm2",
    scope: "render",
    createdAt: "2026-12-01T10:00:00Z",
    lastUsedAt: "2026-12-12T09:05:19Z",
  },
];

const grantFixture = {
  id: "test-grant",
  clientId: "test-client",
  clientName: "Test-Agent",
  userId: "fixture-user-id",
  userName: "Alice Example",
  scopes: ["openid", "profile", "email"],
  createdAt: "2026-12-11T15:40:12Z",
};

async function openAccessAdmin(page: Page, context: BrowserContext) {
  await signInAdmin(context);
  await page.route(adminApi + "/api-keys", (route) => route.fulfill({ json: keyFixtures }));
  await page.route(adminApi + "/mcp-access", (route) => route.fulfill({ json: [grantFixture] }));
  await page.goto(adminBase + "/verwaltung/zugaenge");
}

test.describe.parallel("mocked access views", () => {
  test("lays out, searches and sorts the access tables", async ({ context, page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAccessAdmin(page, context);

    const heading = page.getByRole("heading", { name: "Zugänge", level: 1 });
    await expect(heading).toBeFocused();
    await expect(page).toHaveTitle("Zugänge · NeoReport");
    await expect(page.getByText("Anmeldewege")).toHaveCount(0);
    await expect(page.getByText(grantFixture.userId)).toHaveCount(0);
    const docs = page.getByRole("link", { name: "API-Dokumentation" });
    await expect(docs).toHaveAttribute("href", adminBase + "/api/docs");
    await page.keyboard.press("Tab");
    await expect(docs).toBeFocused();
    await expect(docs).toHaveCSS("outline-width", "2px");
    await expect(docs).toHaveCSS("outline-offset", "2px");

    const keys = page.getByRole("table", { name: "API-Schlüssel" });
    const firstKey = keys.locator("tbody tr").first();
    await expect(firstKey).toContainText(keyFixtures[1]!.name);
    await expect(keys.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    await keys.getByRole("button", { name: "Erstellt" }).click();
    await expect(firstKey).toContainText(keyFixtures[0]!.name);
    await expect(firstKey.locator("time")).toHaveAttribute("datetime", keyFixtures[0]!.createdAt);
    await expect(firstKey.locator("time")).toHaveAttribute("title", /2026/);
    await keys.getByRole("button", { name: "Zuletzt verwendet" }).click();
    await expect(firstKey).toContainText(keyFixtures[1]!.name);
    await page.getByRole("searchbox", { name: "API-Schlüssel durchsuchen" }).fill("MASSENDRUCK");
    await expect(keys.locator("tbody tr")).toHaveCount(1);
    await expect(firstKey).toContainText(keyFixtures[0]!.name);

    const grants = page.getByRole("table", { name: "MCP-Freigaben" });
    await expect(grants.getByRole("columnheader", { name: "Scopes" }).getByRole("button")).toHaveCount(0);
    await grants.getByRole("button", { name: "Konto" }).click();
    await expect(grants.getByRole("columnheader", { name: "Konto" })).toHaveAttribute("aria-sort", "ascending");
    const searchGrants = page.getByRole("searchbox", { name: "MCP-Freigaben durchsuchen" });
    await searchGrants.fill("nicht vorhanden");
    await expect(grants).toContainText("Keine passenden MCP-Freigaben.");
    await searchGrants.fill("Alice");
    await expect(grants).toContainText(grantFixture.clientName);
    await searchGrants.fill("Test-Agent");
    await expect(grants).toContainText(grantFixture.userName);

    const copy = page.getByRole("button", { name: "MCP-Adresse kopieren" });
    await copy.click();
    await expect(page.getByText("In Zwischenablage kopiert")).toBeVisible();
    expect(await page.evaluate("navigator.clipboard.readText()")).toBe(adminBase + "/api/mcp");
    await expect(copy).toBeFocused();
    expect(errors).toEqual([]);
  });

  test("shows recoverable access loader failures next to the administration navigation", async ({ context, page }) => {
    const held = Promise.withResolvers<void>();
    let state: "server-error" | "abort" | "empty" = "server-error";
    await signInAdmin(context);
    await page.route(adminApi + "/api-keys", (route) => route.fulfill({ json: [] }));
    await page.route(adminApi + "/mcp-access", async (route) => {
      await held.promise;
      if (state === "abort") return route.abort();
      if (state === "server-error") return route.fulfill({ status: 503 });
      return route.fulfill({ json: [] });
    });
    await page.goto(adminBase + "/verwaltung/zugaenge");
    const nav = page.getByRole("navigation", { name: "Verwaltung" });
    await expect(nav.getByRole("link", { name: "Zugänge" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("status").filter({ hasText: "Zugänge werden geladen…" })).toBeAttached();
    held.resolve();

    const errorTitle = page.getByRole("heading", { name: "Das hat nicht geklappt", level: 1 });
    const errorText = page.getByText(
      "Die Zugänge konnten nicht geladen werden. Prüfe deine Verbindung und versuch es noch einmal.",
    );
    await expect(errorTitle).toBeFocused();
    await expect(errorText).toBeVisible();
    await expect(nav).toBeVisible();
    const retry = page.getByRole("button", { name: "Erneut versuchen" });
    state = "abort";
    await Promise.all([
      page.waitForEvent("requestfailed", (request) => request.url() === adminApi + "/mcp-access"),
      retry.click(),
    ]);
    await expect(errorText).toBeVisible();
    state = "empty";
    await retry.click();
    await expect(page.getByText("Keine aktiven API-Schlüssel.")).toBeVisible();
    await expect(page.getByText("Keine MCP-Freigaben vorhanden.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Zugänge", level: 1 })).toBeFocused();
  });

  test("keeps focus through key creation and explains failures", async ({ context, page }) => {
    await openAccessAdmin(page, context);
    const held = Promise.withResolvers<void>();
    let status = 400;
    const fakeSecret = "nr_fixture_" + "abcdefgh".repeat(12);
    await page.route(adminApi + "/api-keys", async (route) => {
      if (route.request().method() === "GET") return route.fallback();
      await held.promise;
      return route.fulfill({ status, json: status === 201 ? { key: keyFixtures[0], secret: fakeSecret } : {} });
    });
    const open = page.getByRole("button", { name: "Schlüssel erstellen" });
    const name = page.getByLabel("Wofür ist der Schlüssel?");
    await open.click();
    await expect(name).toBeFocused();
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(open).toBeFocused();
    await open.click();
    await name.fill("Testschlüssel");
    const submit = page.getByRole("button", { name: "Erstellen", exact: true });
    await submit.click();
    const pending = page.getByRole("button", { name: "Wird erstellt…" });
    await expect(pending).toBeDisabled();
    await expect(pending).toBeFocused();
    await expect(pending).toHaveCSS("transition-duration", "0s");
    held.resolve();
    await expect(page.getByText("API-Schlüssel konnte nicht erstellt werden")).toBeVisible();
    await expect(page.getByText("Versuch es gleich noch einmal.", { exact: true })).toBeVisible();
    await expect(submit).toBeFocused();
    await expect(name).toHaveValue("Testschlüssel");

    status = 201;
    await submit.press("Enter");
    const issued = page.getByRole("group", { name: "Neuer API-Schlüssel. Er wird nur jetzt angezeigt." });
    await expect(issued.locator("code")).toHaveText(fakeSecret);
    await expect(issued.getByRole("button", { name: "Kopieren" })).toBeFocused();
    await expect(page.getByText("API-Schlüssel erstellt", { exact: true })).toBeVisible();
    await issued.getByRole("button", { name: "Fertig" }).click();
    await expect(issued).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test("keeps focus when revoking MCP access and refreshes missing grants", async ({ context, page }) => {
    await openAccessAdmin(page, context);
    const held = Promise.withResolvers<void>();
    let revoked = false;
    let state: "abort" | "missing" | "revoke" = "abort";
    await page.route(adminApi + "/mcp-access", (route) => route.fulfill({ json: revoked ? [] : [grantFixture] }));
    await page.route(adminApi + "/mcp-access/" + grantFixture.id, async (route) => {
      if (state === "abort") return route.abort();
      await held.promise;
      revoked = true;
      return route.fulfill({ status: state === "missing" ? 404 : 204 });
    });
    const revoke = page
      .getByRole("table", { name: "MCP-Freigaben" })
      .getByRole("button", { name: "Zugriff entziehen", exact: true });
    const dialog = page.getByRole("alertdialog", { name: "MCP-Zugriff für Alice Example entziehen?" });
    await revoke.click();
    const cancel = dialog.getByRole("button", { name: "Zurück" });
    await expect(cancel).toBeFocused();
    await cancel.press("Escape");
    await expect(revoke).toBeFocused();

    await revoke.click();
    await dialog.getByRole("button", { name: "Zugriff entziehen" }).click();
    const failure = page.getByRole("dialog", { name: "MCP-Zugriff konnte nicht entzogen werden" });
    await expect(failure).toContainText("NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.");
    await expect(revoke).toBeFocused();
    await failure.getByRole("button", { name: "Schließen" }).click();
    await expect(revoke).toBeFocused();

    state = "missing";
    await revoke.click();
    await dialog.getByRole("button", { name: "Zugriff entziehen" }).click();
    const pending = page.getByRole("button", { name: "Wird entzogen…" });
    await expect(pending).toBeDisabled();
    await expect(pending).toBeFocused();
    held.resolve();
    await expect(page.getByText("Die Freigabe gibt es nicht mehr. Die Liste wird neu geladen.")).toBeVisible();
    await expect(page.getByText("Keine MCP-Freigaben vorhanden.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "MCP-Zugänge" })).toBeFocused();

    state = "revoke";
    revoked = false;
    await page.reload();
    await revoke.click();
    await dialog.getByRole("button", { name: "Zugriff entziehen" }).click();
    await expect(page.getByText("MCP-Zugriff entzogen", { exact: true })).toBeVisible();
    await expect(revoke).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "MCP-Zugänge" })).toBeFocused();
  });
});

test("issues a once-visible scoped API key and revokes its real access", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await signInAdmin(context);
    await page.goto(adminBase + "/verwaltung/zugaenge");
    await expect(page.getByRole("heading", { name: "MCP-Zugänge" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "MCP-Adresse" })).toHaveValue(adminBase + "/api/mcp");
    await page.getByRole("button", { name: "Schlüssel erstellen" }).click();
    const name = "Fachverfahren Test " + Date.now();
    await page.getByLabel("Wofür ist der Schlüssel?").fill(name);
    await page.getByRole("button", { name: "Erstellen", exact: true }).click();
    const issued = page.getByRole("group", { name: "Neuer API-Schlüssel. Er wird nur jetzt angezeigt." });
    await expect(issued).toBeVisible();
    const secret = await issued.locator("code").innerText();
    const headers = { "x-api-key": secret };
    const generated = await page.request.post(adminBase + "/api/v1/render", {
      headers,
      data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
    });
    expect(generated.status()).toBe(200);
    expect((await page.request.get(adminApi + "/api-keys", { headers })).status()).toBe(403);
    await page.reload();
    await expect(issued).toHaveCount(0);
    const key = page.getByRole("table", { name: "API-Schlüssel" }).getByRole("row", { name: new RegExp(name) });
    await expect(key).toBeVisible();
    await key.getByRole("button", { name: "Widerrufen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Widerrufen" }).click();
    await expect(key).toHaveCount(0);
    await expect(page.getByText("API-Schlüssel widerrufen", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "API-Schlüssel für Fachverfahren" })).toBeFocused();
    expect(
      (
        await page.request.get(adminBase + "/api/v1/renders/" + generated.headers()["x-render-id"], { headers })
      ).status(),
    ).toBe(401);
    await capturePrMedia(page, "verwaltung-zugaenge");
  } finally {
    await context.close();
  }
});

test("creates a local group and manages its members independently from the repository", async ({ page, context }) => {
  await page.goto(adminBase);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await context.clearCookies();
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/gruppen");
  await page.getByRole("button", { name: "Gruppen", exact: true }).click();
  await page.getByRole("button", { name: "Gruppe hinzufügen" }).click();
  await page.getByLabel("Gruppenname").fill("Personalabteilung");
  await page.getByLabel("Gruppenschlüssel").fill("personal");
  await page.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Personalabteilung" })).toBeVisible();
  await page.getByLabel("Externe Gruppe", { exact: true }).fill("HR-DE");
  await page.getByRole("button", { name: "Zuordnen", exact: true }).click();
  const first = page.getByRole("checkbox", { name: /Alice Example/ });
  await expect(first).not.toBeChecked();
  await expect(page.getByText("OIDC · HR-DE", { exact: true })).toBeVisible();
  await first.click();
  await expect(first).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Gruppen", exact: true }).click();
  await page.getByRole("button", { name: /^Personalabteilung/ }).click();
  await expect(first).toBeChecked();
  await capturePrMedia(page, "lokale-gruppen");
  await first.click();
  await expect(first).not.toBeChecked();
  await expect(page.getByText("OIDC · HR-DE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Zuordnung HR-DE entfernen" }).click();
  await expect(page.getByText("OIDC · HR-DE", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Alle OIDC-Mitglieder/ }).click();
  await expect(page.getByText(/gehören automatisch zu dieser Gruppe/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Umbenennen" })).toBeHidden();
  await expect(first).toHaveCount(0);
});

test("keeps provisioned sources locked while creating and editing another repository", async ({ page, context }) => {
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/vorlagen");
  await expect(page.getByText("Per Environment festgelegt")).toBeVisible();
  await expect(page.getByRole("button", { name: "Bearbeiten", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Repository hinzufügen" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Personalbüro");
  await page.getByLabel("Git-Repository-ID").fill("personal-team");
  await page.getByLabel("Git-Adresse", { exact: false }).fill(demoSource.url);
  await page.getByRole("button", { name: "Speichern und synchronisieren" }).click();
  await expect(page.getByRole("heading", { name: "Personalbüro personal-team" })).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(page.getByLabel("Git-Repository-ID")).toHaveAttribute("readonly", "");
  await page.getByLabel("Name", { exact: true }).fill("Personalservice");
  await page.getByRole("button", { name: "Speichern und synchronisieren" }).click();
  await expect(page.getByRole("heading", { name: "Personalservice personal-team" })).toBeVisible({ timeout: 15000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Personalservice personal-team" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bearbeiten", exact: true })).toHaveCount(1);
  await capturePrMedia(page, "vorlagenquellen");
  await context.clearCookies();
  await context.addCookies([dmsCookie(fakeSessions.admin)]);
  const catalog = await page.request.get(adminBase + "/api/v1/templates");
  expect(catalog.ok()).toBe(true);
  expect(await catalog.json()).not.toContainEqual(expect.objectContaining({ templateRepoId: "personal-team" }));
});

test("previews changes across folders and preserves local rules when their source changes", async ({
  page,
  context,
}) => {
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/gruppen");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const use = page.getByRole("checkbox", { name: "Nutzen für E2E" });
  await button("Unterordner von Demo").click();
  await expect(button("demo/templates")).toBeHidden();
  await button("Unterordner von Demo").click();
  await button("demo/templates/rechnung").click();
  await expect(page.getByText("demo/templates/rechnung", { exact: true })).toBeVisible();
  await button("Hier anpassen").click();
  await button("Gruppe hinzufügen").click();
  await page.getByLabel("Gruppen suchen").fill("OIDC");
  await button("Alle OIDC-Mitglieder").click();
  await page.getByRole("checkbox", { name: "Nutzen für Alle OIDC-Mitglieder" }).check();
  await button("demo/templates").click();
  await button("Hier anpassen").click();
  await button("Niemanden freigeben").click();
  await expect(use).not.toBeChecked();
  await button("demo/templates/rechnung").click();
  await expect(use).toBeChecked();
  await page.getByLabel("Pfad suchen").fill("rechnung");
  await button("Änderungen prüfen").click();
  await expect(page.getByText("templates/access.json", { exact: true })).toBeVisible();
  await expect(page.getByText("templates/rechnung/access.json", { exact: true })).toBeVisible();
  await button("Zurück").click();
  await button("Wieder erben").click();
  await expect(use).toHaveCount(0);
  await expect(button("Regel in templates öffnen")).toBeVisible();
  await button("Entwurf verwerfen").click();
  await expect(use).toBeChecked();
  await expect(use).toBeDisabled();
});

test("overrides inherited permissions, restores the source and submits the draft for independent review", async ({
  page,
  context,
}) => {
  await signInAdmin(context);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(adminBase + "/verwaltung/vorlagen");
  const nav = page.getByRole("navigation", { name: "Verwaltung" });
  const grants = nav.getByRole("button", { name: "Freigaben", exact: true });
  await nav.getByRole("link", { name: "Berechtigungen" }).press("Enter");
  await expect(grants).toBeFocused();
  await expect(grants).toHaveAttribute("aria-pressed", "true");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.getByLabel("Repository filtern")).toHaveValue("");
  const publish = page.getByRole("checkbox", { name: "Veröffentlichen für E2E", exact: true });
  await button("demo/templates/rechnung").click();
  await expect(publish).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Nutzen für E2E" })).toBeChecked();
  await capturePrMedia(page, "freigaben-geerbt");
  await button("Regel in Demo öffnen").click();
  await expect(publish).toBeEnabled();
  await button("Zurück zu Rechnung").click();
  await button("Hier anpassen").click();
  await publish.check();
  await expect(page.getByText(/Neu · .*Wim Writer/)).toBeVisible();
  await button("Wieder erben").click();
  await expect(publish).not.toBeChecked();
  await expect(publish).toBeDisabled();
  await expect(button("Änderungen prüfen")).toHaveCount(0);
  await button("Hier anpassen").click();
  await publish.check();
  await page.getByLabel("Pfad suchen").fill("templates/rechnung");
  const permissions = nav.getByText("Berechtigungen", { exact: true });
  await permissions.press("Enter");
  await expect(grants).toBeHidden();
  await permissions.press("Enter");
  await nav.getByRole("button", { name: "Gruppen", exact: true }).click();
  await expect(button("Gruppe hinzufügen")).toBeVisible();
  await grants.click();
  await expect(publish).toBeChecked();
  await expect(page.getByLabel("Pfad suchen")).toHaveValue("templates/rechnung");
  await page.getByLabel("Repository filtern").selectOption("demo");
  await button("Alle anzeigen").click();
  await button("Mitglieder von E2E").click();
  await expect(page.getByText(/Wim Writer · Manuell/)).toBeVisible();
  await button("Mitglieder von E2E").click();
  await capturePrMedia(page, "freigaben-entwurf");
  await button("Änderungen prüfen").click();
  await expect(page.getByText("templates/rechnung/access.json", { exact: true })).toBeVisible();
  await button("Zur Prüfung einreichen").click();
  await expect(page.getByText("Wartet auf eine zweite Person")).toBeVisible();
  await page.reload();
  await expect(button("Veröffentlichen")).toHaveCount(0);
  await button("Entwurf verwerfen").click();
  await expect(button("Entwurf verwerfen")).toHaveCount(0);
  await button("Benutzer").click();
  await button("Wim Writer").click();
  await page.locator("summary").filter({ hasText: "Rechnung" }).first().click();
  await expect(page.locator("details[open]").getByText("access.json", { exact: true })).toBeVisible();
});

test("limits d.velop template use by group and returns from OIDC to the original folder", async ({
  page,
  context,
  browser,
}) => {
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/gruppen");
  await page.getByRole("button", { name: "Gruppen", exact: true }).click();
  await page.getByRole("button", { name: /^E2E/ }).click();
  const source = page.getByLabel("d.velop-Zugriff", { exact: true });
  await source.selectOption("all");
  const save = page.getByRole("button", { name: "DMS-Zuordnung speichern" });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(source).toBeEnabled();
  await page.reload();
  await page.getByRole("button", { name: "Gruppen", exact: true }).click();
  await expect(source).toHaveValue("all");
  const guest = await browser.newContext();
  try {
    await guest.addCookies([dmsCookie(fakeSessions.outsider)]);
    const preview = adminBase + "/api/v1/templates/demo/rechnung";
    expect((await guest.request.get(preview)).status()).toBe(200);
    await source.selectOption("groups");
    await page.getByLabel("d.velop-Gruppen-IDs").fill(fakeGroups.admin);
    await page.getByRole("button", { name: "DMS-Zuordnung speichern" }).click();
    await expect.poll(async () => (await guest.request.get(preview)).status()).toBe(404);
    await capturePrMedia(page, "dms-gruppen");
    const policy = page.getByRole("checkbox", { name: /Zusätzliche OIDC-Anmeldung/ });
    if (process.env.DVELOP_REQUIRE_OIDC === "false") {
      await expect(policy).toBeDisabled();
      await expect(policy).not.toBeChecked();
      expect(
        (
          await page.request.post(adminApi + "/dms-login", { data: { origin: fakeDvelopUrl, requireOidc: true } })
        ).status(),
      ).toBe(409);
      return;
    }
    await policy.click();
    await expect(policy).toBeChecked();
    expect((await guest.request.get(preview)).status()).toBe(401);
    await guest.addCookies([dmsCookie(fakeSessions.admin)]);
    const entry = await guest.newPage();
    await entry.goto(adminBase + "/api/v1/dms/dvelop/client?repoId=" + fakeRepoId + "&docId=" + fakeObjects.folder);
    await entry.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(entry).toHaveURL(new RegExp("/dms/dvelop[?].*docId=" + fakeObjects.folder));
    await expect(entry.getByText("KD-2026-0042")).toBeVisible();
  } finally {
    await page.request.post(adminApi + "/dms-login", { data: { origin: fakeDvelopUrl, requireOidc: false } });
    await guest.close();
  }
});

test("combines roles and previews the replacement of an assigned role", async ({ page, context }) => {
  await signInAdmin(context);
  await page.goto(adminBase + "/verwaltung/gruppen");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Rollen").click();
  await button("Rolle hinzufügen").click();
  await page.getByLabel("Rollenschlüssel").fill("revision");
  await page.getByRole("checkbox", { name: "Protokoll lesen", exact: true }).check();
  await button("Rolle speichern").click();
  await page.getByRole("checkbox", { name: "Rolle revision", exact: true }).check();
  await button("Zuweisung speichern").click();
  await expect(button("Zuweisung speichern")).toBeDisabled();
  await button("revision").click();
  await button("Rolle löschen").click();
  await expect(button("Löschen bestätigen")).toBeDisabled();
  await page.getByLabel("Ersatzrolle").selectOption("group-manager");
  await expect(page.getByText("Keine Änderung der Verwaltungsrechte")).toBeVisible();
  await page.getByRole("heading", { name: "Berechtigungen", exact: true }).scrollIntoViewIfNeeded();
  await capturePrMedia(page, "rollenmatrix");
  await page.getByLabel("Ersatzrolle").selectOption("admin");
  await button("Löschen bestätigen").click();
  await expect(button("revision")).toHaveCount(0);
});

test("links two live sessions and lets only the administrator move a previously assigned identity", async ({
  page,
  context,
  browser,
}) => {
  await signInAdmin(context);
  const entry = adminBase + "/api/v1/dms/dvelop/client?repoId=" + fakeRepoId + "&docId=" + fakeObjects.folder;
  await context.addCookies([dmsCookie(fakeSessions.sameEmail)]);
  await page.goto(entry);
  await expect(page.getByText("KD-2026-0042")).toBeVisible();
  await context.addCookies([dmsCookie(fakeSessions.alternative)]);
  await page.goto(entry);
  await expect(page.getByText(/alice@dvelop.test/)).toBeVisible();
  await capturePrMedia(page, "konten-verknuepfen");
  await page.getByRole("button", { name: "Beide Konten verknüpfen" }).click();
  await expect(page.getByText("KD-2026-0042")).toBeVisible();

  const separate = await browser.newContext();
  try {
    await separate.addCookies([dmsCookie(fakeSessions.separate)]);
    const profile = adminBase + "/api/v1/me";
    expect(await (await separate.request.get(profile)).json()).toMatchObject({ name: "Alice Archiv" });
    await context.addCookies([dmsCookie(fakeSessions.separate)]);
    await page.goto(entry);
    await expect(page.getByText(/Nur ein Systemadmin/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Beide Konten verknüpfen" })).toHaveCount(0);
    await page.goto(adminBase + "/verwaltung/gruppen");
    await page.getByRole("button", { name: "Benutzer", exact: true }).click();
    await page.getByRole("button", { name: "Alice Example", exact: true }).click();
    await page.getByLabel("d.velop-Identität").selectOption("local-alice");
    await expect(page.getByText(/Verbindung zu Alice Archiv/)).toBeVisible();
    await capturePrMedia(page, "zuordnung-wechseln");
    await page.getByRole("button", { name: "Zuordnung wechseln" }).click();
    await expect.poll(async () => (await (await separate.request.get(profile)).json()).name).toBe("Alice Example");
  } finally {
    await separate.close();
  }
});
