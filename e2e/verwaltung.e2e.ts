import { expect, test } from "@playwright/test";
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
  const before = await (await page.request.get(templatesApi)).json();
  const synced = page.waitForResponse(`${templatesApi}/sync`);
  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
  const after = await (await synced).json();
  expect(after.commitSha).toBe(before.commitSha);
  expect(after.loadedAt > before.loadedAt).toBe(true);
  await expect(page.getByText("Vorlagen synchronisiert")).toBeVisible();
  await expect(page.getByText(after.commitSha)).toBeVisible();
  await page.getByLabel("d.velop-Repository-ID").fill(fakeRepoId);
  const [diagnosis] = await Promise.all([
    page.waitForResponse(`${fakeDvelopUrl}${dvelopAppPath}/api/v1/admin/dvelop/${fakeRepoId}/installation-test`),
    page.getByRole("button", { name: "Installation prüfen" }).click(),
  ]);
  expect(diagnosis.status()).toBe(200);

  const rows = page.getByRole("table", { name: "Vorlagen" }).locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  await capturePrMedia(page, "verwaltung-vorlagen");

  await page.getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill("rechnung");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Rechnung");
});

const adminBase = fakeDvelopUrl + dvelopAppPath;
const adminApi = adminBase + "/api/v1/admin";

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
