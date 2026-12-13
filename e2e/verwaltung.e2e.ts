import { type BrowserContext, type Page, type Route, expect, test } from "@playwright/test";
import { fakeRepoId, fakeSessions } from "../packages/adapter-dvelop/src/fake-dvelop";
import { invoice } from "./fixtures";
import { dvelopAppPath, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

test("restricts the real template administration to admins and syncs the configured repository", async ({
  context,
  page,
}) => {
  const adminUrl = `${fakeDvelopUrl}${dvelopAppPath}/verwaltung`;
  const templatesApi = `${fakeDvelopUrl}${dvelopAppPath}/api/v1/admin/templates`;
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.writer, url: fakeDvelopUrl }]);
  expect((await page.request.get(templatesApi)).status()).toBe(403);
  expect((await page.request.post(`${templatesApi}/sync`)).status()).toBe(403);
  await page.goto(adminUrl);
  await expect(page.getByRole("heading", { name: "Neues Dokument erstellen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Verwaltung", exact: true })).toHaveCount(0);

  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  const foreign = await page.request.post(`${templatesApi}/sync`, { headers: { Origin: "https://elsewhere.example" } });
  expect(foreign.status()).toBe(403);
  await page.goto(adminUrl);

  await expect(page).toHaveURL(`${adminUrl}/vorlagen`);
  await expect(page).toHaveTitle("Vorlagen & Repositories · NeoReport");
  const before = await (await page.request.get(templatesApi)).json();
  await page.evaluate(`new MutationObserver(() => {
    if (document.querySelector("[data-slot=skeleton], [aria-busy=true]")) document.body.dataset.flicker = "true";
  }).observe(document.body, { childList: true, subtree: true, attributes: true })`);
  const synced = page.waitForResponse(`${templatesApi}/sync`);
  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
  const after = await (await synced).json();
  expect(after.commitSha).toBe(before.commitSha);
  expect(after.loadedAt > before.loadedAt).toBe(true);
  await expect(page.getByText("Vorlagen synchronisiert")).toBeVisible();
  await expect(
    page.getByText(`Stand ${after.commitSha.slice(0, 7)}, ${after.templates.length} Vorlagen.`),
  ).toBeVisible();
  await expect(page.getByText(after.commitSha)).toBeVisible();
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
  branch: "main",
  commitSha: "efe612a8c0d94b6f2e1a7c35b9d04f81e6a2c7d3",
  loadedAt: "2026-12-12T08:14:03.000Z",
  typstVersion: "0.14.2",
  templates: [
    { id: "rechnung", title: "Rechnung", description: "Rechnung mit Positionen und Steuer." },
    { id: "geschaeftsbrief", title: "Geschäftsbrief", description: "Brief nach DIN 5008." },
    { id: "arbeitszeugnis", title: "Arbeitszeugnis", description: "Qualifiziertes Arbeitszeugnis." },
  ],
};

async function openTemplateAdmin(page: Page, context: BrowserContext, templates: (route: Route) => unknown) {
  await page.route(adminApi + "/templates", templates);
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  await page.goto(adminBase + "/verwaltung/vorlagen");
}

test("lays out the template administration and searches from the first page", async ({ context, page }) => {
  const templates = Array.from({ length: 25 }, (_, index) => ({
    id: `vorlage-${index + 1}`,
    title: `Vorlage ${String(index + 1).padStart(2, "0")}`,
    description: `Beschreibung ${index + 1}`,
  })).toReversed();
  await openTemplateAdmin(page, context, (route) => route.fulfill({ json: { ...repository, templates } }));

  await expect(page.getByRole("heading", { level: 1, name: "Vorlagen & Repositories" })).toBeFocused();
  await expect(page.getByText("Gepflegt wird im Git-Host per Merge Request.", { exact: false })).toBeVisible();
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
  await openTemplateAdmin(page, context, (route) => route.fulfill({ json: repository }));
  const held = Promise.withResolvers<void>();
  let abort = false;
  await page.route(adminApi + "/templates/sync", async (route) => {
    if (abort) return route.abort();
    await held.promise;
    await route.fulfill({ status: 502, json: { error: "Git synchronization failed" } });
  });

  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
  await expect(page.getByRole("button", { name: "Wird synchronisiert…" })).toBeFocused();
  held.resolve();
  await expect(page.getByText("Vorlagen konnten nicht synchronisiert werden")).toBeVisible();
  await expect(
    page.getByText("Der Git-Host hat nicht geantwortet oder das Repository ist nicht lesbar."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Jetzt synchronisieren" })).toBeFocused();

  await page.reload();
  abort = true;
  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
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
              { bindingId: "rechnung-ausgang", templateId: "rechnung", problems: [], unmapped: [] },
              {
                bindingId: "rechnung-kopie",
                templateId: "rechnung",
                problems: ["Kostenstelle ist nicht zugeordnet"],
                unmapped: [],
              },
            ],
          },
        })
      : route.fulfill({ status, json: { error: "failed" } }),
  );
  await openTemplateAdmin(page, context, (route) => route.fulfill({ json: repository }));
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

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("keeps the template administration inside the viewport", async ({ context, page }) => {
    let fail = false;
    await openTemplateAdmin(page, context, (route) =>
      fail ? route.fulfill({ status: 503, json: { error: "unavailable" } }) : route.fulfill({ json: repository }),
    );
    const table = page.getByRole("table", { name: "Vorlagen" });
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("button", { name: "Jetzt synchronisieren" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Jetzt synchronisieren" })).toBeInViewport();
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);

    fail = true;
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Das hat nicht geklappt" })).toBeVisible();
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
  });
});

test("manages a writer's real batch without exposing recipient documents", async ({ context, page, playwright }) => {
  const writer = await playwright.request.newContext({
    extraHTTPHeaders: { Cookie: "AuthSessionId=" + fakeSessions.writer },
  });
  const queued = await writer.post(adminBase + "/api/v1/batches", {
    data: {
      templateId: "rechnung",
      target: "download",
      items: Array.from({ length: 60 }, () => ({ payload: invoice, fileName: "vertraulich.pdf" })),
    },
  });
  expect(queued.status()).toBe(202);
  const { batchId, items } = await queued.json();
  expect((await writer.get(adminApi + "/batches")).status()).toBe(403);
  await writer.dispose();

  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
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
  const batch = await (await page.request.get(adminApi + "/batches/" + batchId)).json();
  expect(batch.cancelled).toBeGreaterThan(0);
  expect(batch.items[0]).not.toHaveProperty("fileName");
  await capturePrMedia(page, "verwaltung-auftraege");
});

test("keeps status filter matches visible after paging to the end of the batch list", async ({ context, page }) => {
  const batches = Array.from({ length: 23 }, (_, index) => ({
    batchId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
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
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  await page.goto(adminBase + "/verwaltung/auftraege");
  const next = page.getByRole("button", { name: "Weiter" });
  await next.click();
  await next.click();
  await expect(page.getByText("21–23 von 23 Einträgen")).toBeVisible();

  await page.getByLabel("Nach Status filtern").selectOption("fehlgeschlagen");
  const rows = page.getByRole("table", { name: "Aufträge" }).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Fehlgeschlagen");
});

test("shows persisted events and exports the active audit filters", async ({ context, page }) => {
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  const sync = await page.request.post(adminApi + "/templates/sync");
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
  expect((await download).suggestedFilename()).toBe("neoreport-protokoll.csv");
  await capturePrMedia(page, "verwaltung-protokoll");
});

test("issues a once-visible scoped API key and revokes its real access", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
    await page.goto(adminBase + "/verwaltung/zugaenge");
    await expect(page.getByRole("heading", { name: "MCP-Zugänge" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "MCP-Adresse" })).toHaveValue(adminBase + "/api/mcp");
    await page.getByRole("button", { name: "Schlüssel erstellen" }).click();
    const name = "Fachverfahren Test " + Date.now();
    await page.getByLabel("Wofür ist der Schlüssel?").fill(name);
    await page.getByRole("button", { name: "Erstellen", exact: true }).click();
    const issued = page.getByLabel(/Neuer API-Schlüssel/);
    await expect(issued).toBeVisible();
    const secret = await issued.inputValue();
    const headers = { "x-api-key": secret };
    const generated = await page.request.post(adminBase + "/api/v1/render", {
      headers,
      data: { templateId: "rechnung", payload: invoice },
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
