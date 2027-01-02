import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { createDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";
import { invoice } from "./fixtures";
import { paperlessToken, paperlessUrl } from "./paperless";
import { capturePrMedia } from "./pr-media";

test.describe.configure({ mode: "parallel" });

async function paperless(request: APIRequestContext, path: string) {
  const response = await request.get(`${paperlessUrl}${path}`, {
    headers: { Authorization: `Token ${await paperlessToken()}` },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test("stores an invoice in Paperless-ngx, retries without duplicate and prefills a form from it", async ({ page }) => {
  const invoiceNumber = `RE-DMS-${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  expect(await (await page.request.get("/api/v1/dms/status")).json()).toEqual({ enabled: true, adapter: "paperless" });

  await page.goto("/vorlagen/demo/rechnung");
  await page.getByLabel("Firma oder Name").fill("Hofmann Bau GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Am Werkhof 7");
  await page.getByLabel("PLZ").fill("54321");
  await page.getByLabel("Ort *", { exact: true }).fill("Beispielstadt");
  await page.getByLabel("Kundennummer").fill("K-10233");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Rechnungsnummer").fill(invoiceNumber);
  await page.getByLabel("Rechnungsdatum").fill("2026-12-10");
  await page.getByLabel("Kostenstelle").fill("4711");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByLabel("Beschreibung").fill("Wartung der Heizungsanlage");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");

  const [response] = await Promise.all([
    page.waitForResponse("**/api/v1/dms/store"),
    page.getByRole("button", { name: "Im DMS ablegen" }).first().click(),
  ]);
  expect(response.status()).toBe(201);
  const { renderId, objectId } = await response.json();
  await expect(page.getByRole("heading", { name: "Im DMS abgelegt" })).toBeVisible();
  await expect(page.getByRole("main").getByText(objectId, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Im DMS öffnen" })).toHaveAttribute(
    "href",
    `${paperlessUrl}/documents/${objectId}/details`,
  );
  await capturePrMedia(page, "dms-paperless-store");

  expect(await (await page.request.get(`/api/v1/renders/${renderId}`)).json()).toMatchObject({
    templateRepoId: "demo",
    templateId: "rechnung",
    target: "create",
    status: "succeeded",
    error: null,
    dms: "paperless",
    dmsObjectId: objectId,
  });

  const document = await paperless(page.request, `/api/documents/${objectId}/`);
  expect(document).toMatchObject({ title: invoiceNumber, created: "2026-12-10" });
  expect((await paperless(page.request, `/api/correspondents/${document.correspondent}/`)).name).toBe(
    "Hofmann Bau GmbH",
  );
  const fieldIds = document.custom_fields.map(({ field }: { field: number }) => field).join(",");
  const fields = await paperless(page.request, `/api/custom_fields/?id__in=${fieldIds}`);
  const fieldNames = new Map(fields.results.map(({ id, name }: { id: number; name: string }) => [id, name]));
  expect(
    Object.fromEntries(
      document.custom_fields.map(({ field, value }: { field: number; value: unknown }) => [
        fieldNames.get(field),
        value,
      ]),
    ),
  ).toEqual({ Kundennummer: "K-10233", Kostenstelle: "4711" });
  const byUniqueTag = `/api/documents/?tags__name__iexact=${encodeURIComponent(`neoreport:${renderId}`)}`;
  expect((await paperless(page.request, byUniqueTag)).count).toBe(1);

  const envelope = await (await page.request.get(`/api/v1/dms/objects/${objectId}/envelope`)).json();
  const stored = response.request().postDataJSON();
  expect(stored.renderId).toBe(renderId);
  const { kostenstelle, ...embeddedInvoice } = stored.payload.rechnung;
  expect(kostenstelle).toBe("4711");
  expect(envelope).toMatchObject({
    templateRepoId: "demo",
    templateId: "rechnung",
    manifest: { templateRepoId: "demo", templateId: "rechnung", commitSha: expect.stringMatching(/^[0-9a-f]{40}$/) },
    schema: { title: "Rechnung" },
  });
  expect(envelope.payload).toEqual({ ...stored.payload, rechnung: embeddedInvoice });

  const retry = await page.request.post("/api/v1/dms/store", { data: { ...stored, renderId } });
  expect(retry.status()).toBe(200);
  expect(await retry.json()).toMatchObject({ renderId, objectId });
  expect((await paperless(page.request, byUniqueTag)).count).toBe(1);

  const prefill = await page.request.get(
    `/api/v1/dms/objects/${objectId}/prefill?templateRepoId=demo&templateId=rechnung`,
  );
  expect((await prefill.json()).payload).toEqual({
    kunde: { name: "Hofmann Bau GmbH", kundennummer: "K-10233" },
    rechnung: { nummer: invoiceNumber, datum: "2026-12-10", kostenstelle: "4711" },
  });
  await page.goto("/vorlagen/demo/rechnung");
  await page.getByLabel("Firma oder Name").fill("Entwurf ohne DMS");
  await page.context().clearCookies();
  await page.goto(`/vorlagen/demo/rechnung?dmsObjectId=${objectId}`);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByText("Aus dem DMS übernommen")).toBeVisible();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Hofmann Bau GmbH");
  await expect(page.getByLabel("Kundennummer")).toHaveValue("K-10233");
  await capturePrMedia(page, "dms-paperless-prefill");
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByLabel("Rechnungsnummer")).toHaveValue(invoiceNumber);
  await expect(page.getByLabel("Kostenstelle")).toHaveValue("4711");
});

test("rejects unknown DMS objects, foreign renders and download retries, and opens the form on prefill failure", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();

  expect(
    (
      await page.request.get("/api/v1/dms/objects/not-a-number/prefill?templateRepoId=demo&templateId=rechnung")
    ).status(),
  ).toBe(404);
  expect((await page.request.get("/api/v1/dms/objects/999999/envelope")).status()).toBe(404);

  const download = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(download.status()).toBe(200);
  const downloadRenderId = download.headers()["x-render-id"];
  expect(downloadRenderId).toBeTruthy();
  const downloadRetry = await page.request.post("/api/v1/dms/store", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice, renderId: downloadRenderId },
  });
  expect(downloadRetry.status()).toBe(404);

  const db = createDatabase(parseEnv(process.env).DATABASE_URL);
  const otherUserId = `e2e-other-${randomUUID()}`;
  const otherRenderId = randomUUID();
  await db.$client.query('INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)', [
    otherUserId,
    "Bob Example",
    `${otherUserId}@neoreport.local`,
  ]);
  await db.$client.query(
    "INSERT INTO \"render\" (id, user_id, template_repo_id, template_id, commit_sha, file_name, target, status, dms) VALUES ($1, $2, 'demo', $3, $4, $5, $6, $7, $8)",
    [otherRenderId, otherUserId, "rechnung", "0".repeat(40), "rechnung.pdf", "create", "failed", "paperless"],
  );
  try {
    expect((await page.request.get(`/api/v1/renders/${otherRenderId}`)).status()).toBe(404);
    expect(
      (
        await page.request.post("/api/v1/dms/store", {
          data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice, renderId: otherRenderId },
        })
      ).status(),
    ).toBe(404);
  } finally {
    await db.$client.query('DELETE FROM "render" WHERE id = $1', [otherRenderId]);
    await db.$client.query('DELETE FROM "user" WHERE id = $1', [otherUserId]);
    await db.$client.end();
  }

  await page.goto("/vorlagen/demo/rechnung?dmsObjectId=999999");
  await expect(page.getByRole("heading", { level: 1, name: "Rechnung" })).toBeVisible();
  await expect(page.getByText("Die Angaben aus dem DMS konnten nicht geladen werden.")).toBeVisible();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("");
});

function recipient(name: string, nummer: string) {
  return { ...invoice, kunde: { ...invoice.kunde, name }, rechnung: { ...invoice.rechnung, nummer } };
}

test("stores a serial letter in Paperless-ngx with one document per recipient", async ({ page }) => {
  const run = Date.now();
  const numbers = [`RE-SB-DMS-${run}-1`, `RE-SB-DMS-${run}-2`];
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page).toHaveTitle("Neues Dokument erstellen · NeoReport");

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

  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/batches/${batchId}`)).json()).pending, {
      timeout: 60_000,
    })
    .toBe(0);
  const batch = await (await page.request.get(`/api/v1/batches/${batchId}`)).json();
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
