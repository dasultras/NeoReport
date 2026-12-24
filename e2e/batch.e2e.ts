import { randomUUID } from "node:crypto";
import { readFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { createDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { invoice } from "./fixtures";
import { paperlessToken, paperlessUrl } from "./paperless";
import { pdfStorageDir } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

function recipient(name: string, nummer: string) {
  return { ...invoice, kunde: { ...invoice.kunde, name }, rechnung: { ...invoice.rechnung, nummer } };
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page).toHaveTitle("Neues Dokument erstellen · NeoReport");
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const listFixture = [
  {
    batchId: "5c90e4f2-0000-4000-8000-000000000003",
    templateRepoId: "demo",
    templateId: "rechnung",
    target: "create",
    total: 5,
    pending: 0,
    succeeded: 3,
    failed: 2,
    cancelled: 0,
    createdAt: ago(3 * 24 * 60),
  },
  {
    batchId: "3f2a9c1e-0000-4000-8000-000000000001",
    templateRepoId: "demo",
    templateId: "rechnung",
    target: "download",
    total: 40,
    pending: 28,
    succeeded: 11,
    failed: 1,
    cancelled: 0,
    createdAt: ago(2),
  },
  {
    batchId: "b81d07aa-0000-4000-8000-000000000002",
    templateRepoId: "demo",
    templateId: "brief",
    target: "download",
    total: 12,
    pending: 0,
    succeeded: 12,
    failed: 0,
    cancelled: 0,
    createdAt: ago(24 * 60),
  },
];

async function routeBatchList(page: Page) {
  await page.route("**/api/v1/batches", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: listFixture }) : route.fallback(),
  );
}

const detailId = "3f2a9c1e-0000-4000-8000-000000000001";
const longFileName = "rechnung-4-hofmann-bau-gmbh-niederlassung-beispielstadt-sued-re-2026-0004.pdf";

function detailFixture(state: "running" | "failed" | "retried", fileName4 = "rechnung-4.pdf") {
  const items = Array.from({ length: 40 }, (_, index) => {
    const n = index + 1;
    const item = {
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      fileName: n === 4 ? fileName4 : `rechnung-${n}.pdf`,
      status: "succeeded",
      error: null as string | null,
      dms: null,
      dmsObjectId: null,
      dmsVersionId: null,
      pdfAvailable: n !== 3,
      createdAt: ago(2),
      updatedAt: ago(1),
    };
    const broken = { ...item, error: "Typst-Kompilierung fehlgeschlagen.", pdfAvailable: false };
    if (state === "running" && n === 2) return { ...broken, status: "pending" };
    if (state === "running" && (n === 9 || n === 10 || n > 15))
      return { ...item, status: "pending", pdfAvailable: false };
    if (n === 2 || n === 6) return { ...broken, status: state === "retried" ? "pending" : "failed" };
    return item;
  }).toReversed();
  const count = (status: string) => items.filter((item) => item.status === status).length;
  return {
    batchId: detailId,
    templateRepoId: "demo",
    templateId: "rechnung",
    target: "download",
    dms: null,
    total: items.length,
    pending: count("pending"),
    succeeded: count("succeeded"),
    failed: count("failed"),
    cancelled: 0,
    createdAt: ago(2),
    updatedAt: ago(1),
    items,
  };
}

async function routeBatchDetail(page: Page, fixture: () => ReturnType<typeof detailFixture>) {
  let requests = 0;
  await page.route(`**/api/v1/batches/${detailId}`, (route) => {
    requests += 1;
    return route.fulfill({ json: fixture() });
  });
  return () => requests;
}

async function waitUntilSettled(request: APIRequestContext, batchId: string) {
  await expect
    .poll(async () => (await (await request.get(`/api/v1/batches/${batchId}`)).json()).pending, { timeout: 60_000 })
    .toBe(0);
  return (await request.get(`/api/v1/batches/${batchId}`)).json();
}

test("renders a serial letter as PDF files and restores each recipient from its PDF", async ({ page }) => {
  const recipients = [recipient("Hofmann Bau GmbH", "RE-SB-0001"), recipient("Keller Haustechnik KG", "RE-SB-0002")];
  await signIn(page);

  await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Serienbrief" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief" })).toBeVisible();
  await page.getByLabel("Vorlage", { exact: true }).selectOption("demo/rechnung");
  await page.getByRole("button", { name: "Beispieldaten einfügen" }).click();
  const textarea = page.getByLabel("Empfänger als JSON-Array");
  await expect(textarea).toHaveValue(/"RE-2026-0042"/);
  expect(JSON.parse(await textarea.inputValue())).toHaveLength(2);

  await textarea.fill("[{}");
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByText("Gib ein JSON-Array mit mindestens einem Objekt pro Empfänger an.")).toBeVisible();

  await textarea.fill(JSON.stringify([recipients[0], { kunde: {} }]));
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByText("Nicht alle Empfänger passen zur Vorlage")).toBeVisible();
  await expect(page.getByText("Empfänger 2: Firma oder Name (kunde.name): Diese Angabe fehlt noch.")).toBeVisible();
  await capturePrMedia(page, "serienbrief-fehler");

  await textarea.fill(JSON.stringify(Array.from({ length: 201 }, () => recipients[0])));
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByText(/^Erlaubt sind höchstens 200 Empfänger, hier sind es 201\./)).toBeVisible();

  await textarea.fill(JSON.stringify(recipients));
  await expect(page.getByRole("radio", { name: "Als PDF-Dateien erzeugen" })).toBeChecked();
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page).toHaveURL(/\/serienbrief\/[0-9a-f-]{36}$/);
  const batchId = page.url().split("/").at(-1) ?? "";

  const table = page.getByRole("table", { name: "Empfänger" });
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief Rechnung" })).toBeVisible();
  await expect(page).toHaveTitle("Serienbrief Rechnung · NeoReport");
  await expect(table.getByText("Fertig")).toHaveCount(2, { timeout: 60_000 });
  await expect(page.getByText("2 von 2")).toBeVisible();
  await expect(page.getByRole("button", { name: "Fehlgeschlagene wiederholen" })).toBeHidden();
  await capturePrMedia(page, "serienbrief-batch");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    table
      .getByRole("row", { name: /rechnung-2\.pdf/ })
      .getByRole("link", { name: "PDF herunterladen" })
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe("rechnung-2.pdf");
  const envelope = await extractEnvelope(await readFile(await download.path()));
  expect(envelope?.payload).toEqual(recipients[1]);

  const { items } = await (await page.request.get(`/api/v1/batches/${batchId}`)).json();
  const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(join(pdfStorageDir, `${items[0].id}.pdf`), expired, expired);
  await page.reload();
  const first = table.getByRole("row", { name: /rechnung-1\.pdf/ });
  await expect(first.getByText("PDF nicht mehr verfügbar")).toBeVisible();
  await expect(first.getByText("Fertig")).toBeVisible();
  await expect(first.getByRole("link", { name: "PDF herunterladen" })).toBeHidden();
  await capturePrMedia(page, "serienbrief-pdf-abgelaufen");
  expect((await page.request.get(`/api/v1/batches/${batchId}/items/${items[0].id}/pdf`)).status()).toBe(404);

  await page.getByRole("link", { name: "Alle Serienbriefe" }).click();
  const batches = page.getByRole("table", { name: "Deine Serienbriefe" });
  await expect(batches.getByRole("row", { name: new RegExp(batchId.slice(0, 8)) })).toContainText("Abgeschlossen");
  expect(await (await page.request.get("/api/v1/batches")).json()).toContainEqual(
    expect.objectContaining({
      batchId,
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "download",
      total: 2,
      succeeded: 2,
    }),
  );
});

test("sorts and searches the batch list", async ({ page }) => {
  await signIn(page);
  await routeBatchList(page);
  await page.goto("/serienbrief");
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief" })).toBeFocused();
  await expect(page).toHaveTitle("Serienbrief · NeoReport");

  const table = page.getByRole("table", { name: "Deine Serienbriefe" });
  const rows = table.locator("tbody tr");
  await expect(table.getByRole("columnheader", { name: "Gestartet" })).toHaveAttribute("aria-sort", "descending");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("3f2a9c1e");
  await expect(rows.nth(2)).toContainText("5c90e4f2");
  await expect(rows.nth(1).getByRole("cell", { name: "Geschäftsbrief" })).toBeVisible();
  await expect(page.getByLabel("Sortierung")).toBeHidden();

  await table.getByRole("button", { name: "Vorlage" }).click();
  await expect(table.getByRole("columnheader", { name: "Vorlage" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.nth(0)).toContainText("Geschäftsbrief");

  const search = page.getByRole("searchbox", { name: "Deine Serienbriefe durchsuchen" });
  await search.fill("geschäfts");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("b81d07aa");
  await search.fill("5c90e4f2");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("DMS");
  await search.fill("gibt es nicht");
  await expect(table.getByText("Kein Serienbrief passt zur Suche.")).toBeVisible();

  await search.clear();
  await page.getByLabel("Vorlage", { exact: true }).selectOption("demo/rechnung");
  await page.getByRole("button", { name: "Beispieldaten einfügen" }).click();
  await expect(page.getByLabel("Empfänger als JSON-Array")).toHaveValue(/"RE-2026-0042"/);
  await capturePrMedia(page, "serienbrief-desktop");
});

test("shows a batch under its template title and sorts and searches its recipients", async ({ page }) => {
  await signIn(page);
  await routeBatchDetail(page, () => detailFixture("running"));
  await page.goto(`/serienbrief/${detailId}`);

  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief Rechnung" })).toBeFocused();
  await expect(page).toHaveTitle("Serienbrief Rechnung · NeoReport");
  await expect(page.getByRole("link", { name: "Alle Serienbriefe" })).not.toHaveAttribute("aria-current");
  await expect(page.getByRole("progressbar", { name: "Fortschritt" })).toHaveAttribute(
    "aria-valuetext",
    "12 von 40, 1 fehlgeschlagen",
  );

  const table = page.getByRole("table", { name: "Empfänger" });
  const rows = table.locator("tbody tr");
  await expect(table.getByRole("columnheader", { name: "Datei" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows).toHaveCount(10);
  await expect(rows.nth(0)).toContainText("rechnung-1.pdf");
  await expect(rows.nth(9)).toContainText("rechnung-10.pdf");
  await expect(page.getByText("1–10 von 40 Empfängern")).toBeVisible();
  await expect(table.getByRole("row", { name: /rechnung-2\.pdf/ })).toContainText(
    "Wird wiederholtTypst-Kompilierung fehlgeschlagen.",
  );
  await expect(page.getByLabel("Sortierung")).toBeHidden();
  await capturePrMedia(page, "serienbrief-detail-desktop");

  await table.getByRole("button", { name: "Status" }).click();
  await expect(table.getByRole("columnheader", { name: "Status" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.nth(0)).toContainText("Ausstehend");
  await table.getByRole("button", { name: "Status" }).click();
  await expect(rows.nth(0)).toContainText("rechnung-6.pdfFehlgeschlagen");
  await expect(rows.nth(1)).toContainText("Fertig");

  const search = page.getByRole("searchbox", { name: "Empfänger durchsuchen" });
  await search.fill("rechnung-6.");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("rechnung-6.pdf");
  await search.fill("gibt es nicht");
  await expect(table.getByText("Keine Datei passt zur Suche.")).toBeVisible();
});

test("refreshes a running batch without showing the loading skeleton or leaving the page", async ({ page }) => {
  await signIn(page);
  const requests = await routeBatchDetail(page, () => detailFixture("running"));
  await page.goto(`/serienbrief/${detailId}`);
  const next = page.getByRole("button", { name: "Weiter" });
  await next.click();
  await expect(page.getByText("11–20 von 40 Empfängern")).toBeVisible();

  await page.evaluate(`new MutationObserver(() => {
    if (document.querySelector("[data-slot=skeleton], main[aria-busy=true]")) document.body.dataset.flicker = "true";
  }).observe(document.body, { childList: true, subtree: true, attributes: true })`);
  const seen = requests();
  await expect.poll(requests, { timeout: 10_000 }).toBeGreaterThanOrEqual(seen + 3);
  await expect(page.getByText("11–20 von 40 Empfängern")).toBeVisible();
  await expect(next).toBeFocused();
  await expect(page.locator("body")).not.toHaveAttribute("data-flicker");
});

test("keeps the last state of a running batch while the connection drops and then continues", async ({ page }) => {
  await signIn(page);
  const requests = await routeBatchDetail(page, () => detailFixture("running"));
  await page.goto(`/serienbrief/${detailId}`);
  const progress = page.getByRole("progressbar", { name: "Fortschritt" });
  await expect(progress).toHaveAttribute("aria-valuetext", "12 von 40, 1 fehlgeschlagen");

  let dropped = 0;
  await page.route("**/api/v1/**", (route) => {
    dropped += 1;
    return route.abort("internetdisconnected");
  });
  await expect.poll(() => dropped, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
  await expect(progress).toHaveAttribute("aria-valuetext", "12 von 40, 1 fehlgeschlagen");

  const seen = requests();
  await page.unroute("**/api/v1/**");
  await expect.poll(requests, { timeout: 10_000 }).toBeGreaterThan(seen);
});

test("starts one batch when the response to the first click is lost", async ({ page }) => {
  await signIn(page);
  await page.goto("/serienbrief");
  const batchIds: string[] = [];
  await page.route("**/api/v1/batches", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    batchIds.push(route.request().postDataJSON().batchId);
    if (batchIds.length > 1) return route.continue();
    expect((await route.fetch()).status()).toBe(202);
    await route.abort("connectionreset");
  });

  await page.getByLabel("Vorlage", { exact: true }).selectOption("demo/rechnung");
  await page
    .getByLabel("Empfänger als JSON-Array")
    .fill(JSON.stringify([recipient("Hofmann Bau GmbH", "RE-SB-LOST-1")]));
  const start = page.getByRole("button", { name: "Serienbrief starten" });
  await start.click();
  await expect(page.getByText("Der Serienbrief konnte nicht gestartet werden.")).toBeVisible();
  await start.click();
  await expect(page).toHaveURL(new RegExp(`/serienbrief/${batchIds[0]}$`));
  expect(batchIds).toEqual([batchIds[0], batchIds[0]]);
});

test("keeps focus while retrying and moves it to the heading afterwards", async ({ page }) => {
  await signIn(page);
  let retried = false;
  await routeBatchDetail(page, () => detailFixture(retried ? "retried" : "failed"));
  const held = Promise.withResolvers<void>();
  await page.route(`**/api/v1/batches/${detailId}/retry`, async (route) => {
    await held.promise;
    retried = true;
    await route.fulfill({ status: 202, json: { batchId: detailId, retried: 2 } });
  });
  await page.goto(`/serienbrief/${detailId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief Rechnung" })).toBeVisible();

  await page.getByRole("button", { name: "Fehlgeschlagene wiederholen" }).click();
  await expect(page.getByRole("button", { name: "Wird gestartet…" })).toBeFocused();
  held.resolve();
  await expect(page.getByText("Fehlgeschlagene werden wiederholt")).toBeVisible();
  await expect(page.getByText("2 Empfänger sind wieder in der Warteschlange.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Serienbrief Rechnung" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Fehlgeschlagene wiederholen" })).toBeHidden();
});

test("disables the whole form for readers", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), role: "reader" } });
  });
  await page.goto("/serienbrief");
  await expect(page.getByText("Mitglieder und Admins können Serienbriefe starten.")).toBeVisible();
  await expect(page.getByLabel("Vorlage", { exact: true })).toBeDisabled();
  await expect(page.getByRole("radio", { name: "Als PDF-Dateien erzeugen" })).toBeDisabled();
  await expect(page.getByLabel("Empfänger als JSON-Array")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Beispieldaten einfügen" })).toBeDisabled();
  await expect(page.getByLabel("JSON-Datei laden")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Serienbrief starten" })).toBeDisabled();
});

test("shows an oversized recipient list at the field and keeps focus while starting", async ({ page }) => {
  await signIn(page);
  await page.goto("/serienbrief");
  const held = Promise.withResolvers<void>();
  await page.route("**/api/v1/batches", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held.promise;
    await route.fulfill({ status: 413, json: { error: "Payload Too Large" } });
  });

  await page.getByLabel("Vorlage", { exact: true }).selectOption("demo/rechnung");
  const textarea = page.getByLabel("Empfänger als JSON-Array");
  await page.getByLabel("JSON-Datei laden").setInputFiles({
    name: "empfaenger.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify([recipient("Hofmann Bau GmbH", "RE-SB-413")])),
  });
  await expect(textarea).toHaveValue(/RE-SB-413/);

  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByRole("button", { name: "Wird gestartet…" })).toBeFocused();
  held.resolve();
  await expect(
    page.getByText("Die Empfängerdaten sind größer als 5 MiB. Teile sie auf mehrere Serienbriefe auf."),
  ).toBeVisible();
  await expect(textarea).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: "Serienbrief starten" })).toBeFocused();
  await expect(page.getByText("Der Serienbrief konnte nicht gestartet werden.")).toHaveCount(0);
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("stacks the batch list and opens a batch from anywhere in its row", async ({ page }) => {
    await signIn(page);
    await routeBatchList(page);
    await page.goto("/serienbrief");

    const table = page.getByRole("table", { name: "Deine Serienbriefe" });
    const rows = table.locator("tbody tr");
    await expect(table.getByRole("columnheader", { name: "Gestartet" })).toBeHidden();
    const sort = page.getByLabel("Sortierung");
    await expect(sort.locator("option")).toHaveText([
      "Gestartet, neueste zuerst",
      "Gestartet, älteste zuerst",
      "Vorlage, A–Z",
      "Vorlage, Z–A",
      "Status",
    ]);
    await expect(rows.first()).toContainText("3f2a9c1e");
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    await capturePrMedia(page, "serienbrief-mobile");

    await sort.selectOption({ label: "Gestartet, älteste zuerst" });
    await expect(rows.first()).toContainText("5c90e4f2");
    const badge = rows.first().getByText("Fehlgeschlagen", { exact: true });
    await badge.scrollIntoViewIfNeeded();
    const status = await badge.boundingBox();
    if (!status) throw new Error("status badge not rendered");
    await page.touchscreen.tap(status.x + status.width / 2, status.y + status.height / 2);
    await expect(page).toHaveURL(/\/serienbrief\/5c90e4f2-0000-4000-8000-000000000003$/);
  });

  test("stacks the recipients without horizontal overflow", async ({ page }) => {
    await signIn(page);
    await routeBatchDetail(page, () => detailFixture("running", longFileName));
    await page.goto(`/serienbrief/${detailId}`);

    const table = page.getByRole("table", { name: "Empfänger" });
    const rows = table.locator("tbody tr");
    await expect(table.getByRole("columnheader", { name: "Datei" })).toBeHidden();
    const sort = page.getByLabel("Sortierung");
    await expect(sort.locator("option")).toHaveText(["Datei, A–Z", "Datei, Z–A", "Status"]);
    await expect(rows.nth(3)).toContainText(longFileName);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(390);
    expect(await table.evaluate((element) => element.parentElement?.scrollWidth)).toBe(
      await table.evaluate((element) => element.parentElement?.clientWidth),
    );
    await capturePrMedia(page, "serienbrief-detail-mobile");

    await sort.selectOption({ label: "Datei, Z–A" });
    await expect(rows.first()).toContainText("rechnung-40.pdf");
  });
});

test("stores a serial letter in Paperless-ngx with one document per recipient", async ({ page }) => {
  const run = Date.now();
  const numbers = [`RE-SB-DMS-${run}-1`, `RE-SB-DMS-${run}-2`];
  await signIn(page);

  const response = await page.request.post("/api/v1/batches", {
    data: {
      templateRepoId: "demo",
      templateId: "rechnung",
      target: "create",
      items: [
        { payload: recipient("Hofmann Bau GmbH", numbers[0]!) },
        { payload: recipient("Keller Haustechnik KG", numbers[1]!) },
      ],
    },
  });
  expect(response.status()).toBe(202);
  const { batchId, items } = await response.json();
  expect(items).toHaveLength(2);

  const batch = await waitUntilSettled(page.request, batchId);
  expect(batch).toMatchObject({ target: "create", dms: "paperless", total: 2, succeeded: 2, failed: 0 });

  const token = await paperlessToken();
  const titles = await Promise.all(
    batch.items.map(async ({ id, dmsObjectId }: { id: string; dmsObjectId: string }) => {
      const byTag = await page.request.get(
        `${paperlessUrl}/api/documents/?tags__name__iexact=${encodeURIComponent(`neoreport:${id}`)}`,
        { headers: { Authorization: `Token ${token}` } },
      );
      const { count, results } = await byTag.json();
      expect(count).toBe(1);
      expect(String(results[0].id)).toBe(dmsObjectId);
      return results[0].title;
    }),
  );
  expect(titles).toEqual(numbers);

  const retry = await page.request.post(`/api/v1/batches/${batchId}/retry`, { data: {} });
  expect(retry.status()).toBe(202);
  expect(await retry.json()).toEqual({ batchId, retried: 0 });

  const singleRetry = await page.request.post("/api/v1/dms/store", {
    data: {
      templateRepoId: "demo",
      templateId: "rechnung",
      payload: recipient("Hofmann Bau GmbH", numbers[0]!),
      renderId: items[0].id,
    },
  });
  expect(singleRetry.status()).toBe(404);

  await page.goto(`/serienbrief/${batchId}`);
  await expect(page.getByRole("table", { name: "Empfänger" }).getByText("Im DMS")).toHaveCount(2);
});

test("hides other users' batches", async ({ page }) => {
  await signIn(page);
  const db = createDatabase(parseEnv(process.env).DATABASE_URL);
  const otherUserId = `e2e-other-${randomUUID()}`;
  const otherBatchId = randomUUID();
  const otherRenderId = randomUUID();
  await db.$client.query('INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)', [
    otherUserId,
    "Bob Example",
    `${otherUserId}@neoreport.local`,
  ]);
  await db.$client.query(
    'INSERT INTO "render" (id, user_id, batch_id, template_id, commit_sha, file_name, target, status, template_repo_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [
      otherRenderId,
      otherUserId,
      otherBatchId,
      "rechnung",
      "0".repeat(40),
      "rechnung-1.pdf",
      "download",
      "failed",
      "demo",
    ],
  );
  try {
    expect((await page.request.get(`/api/v1/batches/${otherBatchId}`)).status()).toBe(404);
    expect((await page.request.post(`/api/v1/batches/${otherBatchId}/retry`, { data: {} })).status()).toBe(404);
    expect((await page.request.get(`/api/v1/batches/${otherBatchId}/items/${otherRenderId}/pdf`)).status()).toBe(404);
    expect(await (await page.request.get("/api/v1/batches")).json()).not.toContainEqual(
      expect.objectContaining({ batchId: otherBatchId }),
    );
    const [{ status }] = (await db.$client.query('SELECT status FROM "render" WHERE id = $1', [otherRenderId])).rows;
    expect(status).toBe("failed");

    await page.goto(`/serienbrief/${otherBatchId}`);
    await expect(page.getByRole("heading", { level: 1, name: "Serienbrief nicht gefunden" })).toBeFocused();
    await expect(page).toHaveTitle("Serienbrief nicht gefunden · NeoReport");
    await expect(page.getByText("Diesen Serienbrief gibt es nicht, oder er gehört einem anderen Konto.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Zu den Serienbriefen" })).not.toHaveAttribute("aria-current");
  } finally {
    await db.$client.query('DELETE FROM "render" WHERE id = $1', [otherRenderId]);
    await db.$client.query('DELETE FROM "user" WHERE id = $1', [otherUserId]);
    await db.$client.end();
  }
});
