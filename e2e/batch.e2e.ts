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
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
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
  await page.getByLabel("Vorlage").selectOption("rechnung");
  await page.getByRole("button", { name: "Beispieldaten einfügen" }).click();
  const textarea = page.getByLabel("Empfänger als JSON-Array");
  await expect(textarea).toHaveValue(/"RE-2026-0042"/);
  expect(JSON.parse(await textarea.inputValue())).toHaveLength(2);
  await capturePrMedia(page, "serienbrief-start");

  await textarea.fill("[{}");
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByText("Gib ein JSON-Array mit mindestens einem Objekt pro Empfänger an.")).toBeVisible();

  await textarea.fill(JSON.stringify([recipients[0], { kunde: {} }]));
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page.getByText("Nicht alle Empfänger passen zur Vorlage")).toBeVisible();
  await expect(page.getByText(/^Empfänger 2: \.kunde\.name/)).toBeVisible();

  await textarea.fill(JSON.stringify(recipients));
  await expect(page.getByRole("radio", { name: "Als PDF-Dateien erzeugen" })).toBeChecked();
  await page.getByRole("button", { name: "Serienbrief starten" }).click();
  await expect(page).toHaveURL(/\/serienbrief\/[0-9a-f-]{36}$/);
  const batchId = page.url().split("/").at(-1);

  const table = page.getByRole("table", { name: "Empfänger" });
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
  await expect(batches.getByRole("row", { name: /rechnung/ }).first()).toContainText("Abgeschlossen");
  expect(await (await page.request.get("/api/v1/batches")).json()).toContainEqual(
    expect.objectContaining({ batchId, templateId: "rechnung", target: "download", total: 2, succeeded: 2 }),
  );
});

test("stores a serial letter in Paperless-ngx with one document per recipient", async ({ page }) => {
  const run = Date.now();
  const numbers = [`RE-SB-DMS-${run}-1`, `RE-SB-DMS-${run}-2`];
  await signIn(page);

  const response = await page.request.post("/api/v1/batches", {
    data: {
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
    data: { templateId: "rechnung", payload: recipient("Hofmann Bau GmbH", numbers[0]!), renderId: items[0].id },
  });
  expect(singleRetry.status()).toBe(404);

  await page.goto(`/serienbrief/${batchId}`);
  await expect(page.getByRole("table", { name: "Empfänger" }).getByText(`DMS-Objekt`)).toHaveCount(2);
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
    'INSERT INTO "render" (id, user_id, batch_id, template_id, commit_sha, file_name, target, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [otherRenderId, otherUserId, otherBatchId, "rechnung", "0".repeat(40), "rechnung-1.pdf", "download", "failed"],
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
    await expect(page.getByRole("heading", { level: 1, name: "Serienbrief nicht gefunden" })).toBeVisible();
  } finally {
    await db.$client.query('DELETE FROM "render" WHERE id = $1', [otherRenderId]);
    await db.$client.query('DELETE FROM "user" WHERE id = $1', [otherUserId]);
    await db.$client.end();
  }
});
