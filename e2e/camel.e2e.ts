import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { pipeline } from "node:stream";
import { expect, test } from "@playwright/test";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { camelDir, createBatchKey, neoreport, startCamel } from "./camel";
import { capturePrMedia } from "./pr-media";

const samples = join(camelDir, "samples");
const { hostname, port, pathname } = new URL(neoreport);
const camelPort = Number(port) + 1;
const gatePort = camelPort + 1;
const webhook = `http://127.0.0.1:${camelPort}/rechnungen`;
const json = { "content-type": "application/json" };

test("imports CSV, JSON and both XRechnung syntaxes through Apache Camel", async ({ context, page, request }) => {
  test.setTimeout(300_000);
  const { key, secret } = await createBatchKey(context);
  const headers = { "x-api-key": secret };
  const folders = ["inbox", "inbox/done", "inbox/failed"];
  // Closed at first, so NeoReport is unreachable for Camel
  const gate = createServer((socket) => pipeline(socket, connect(Number(port), hostname), socket, () => undefined));
  let unavailable = 0;
  const starting = createHttpServer((_request, response) => {
    unavailable++;
    response.writeHead(503, { connection: "close" }).end();
  });
  const gateUrl = `http://${hostname}:${gatePort}${pathname}`;
  const camel = await startCamel("neoreport.camel.yaml", secret, gateUrl, folders, `--port=${camelPort}`);
  const [inbox, done, failed] = folders.map((folder) => join(camel.data, folder)) as [string, string, string];

  try {
    // The first start pulls the image and downloads the Camel components
    await expect
      .poll(
        () =>
          request.get(webhook).then(
            (response) => response.status(),
            () => 0,
          ),
        { timeout: 240_000 },
      )
      .toBe(405);

    const portal = await readFile(join(samples, "portal.json"), "utf8");
    const ubl = await readFile(join(samples, "xrechnung-ubl.xml"), "utf8");
    const cii = await readFile(join(samples, "xrechnung-cii.xml"), "utf8");
    const csv = await readFile(join(samples, "erp.csv"), "utf8");
    const excel = csv.replaceAll("RE-2026-0101", "RE-2026-0103").replace("480,00", "1.480,00");
    await writeFile(join(inbox, "excel.csv"), "\uFEFF" + excel);
    expect((await request.post(webhook, { headers: json, data: portal })).status()).toBe(500);
    // Camel picks the file up after about two seconds and has to survive the refused connection
    await page.waitForTimeout(4_000);
    starting.listen(gatePort, hostname);
    // The file import has to survive a NeoReport that is still starting, too
    await expect.poll(() => unavailable, { timeout: 15_000 }).toBeGreaterThan(0);
    expect((await request.post(webhook, { headers: json, data: portal })).status()).toBe(503);
    await new Promise((resolve) => starting.close(resolve));
    gate.listen(gatePort, hostname);

    const accepted = await request.post(webhook, { headers: json, data: portal });
    expect(accepted.status()).toBe(202);
    const portalBatch: string = (await accepted.json()).batchId;

    const iban = "DE89370400440532013000";
    const foreignIban = "DE79000000001234567890";
    const terms = "Zahlbar innerhalb von 30 Tagen ohne Abzug.";
    const skonto = "#SKONTO#TAGE=7#PROZENT=2.00#";
    const allowance =
      '<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount currencyID="EUR">88.79</cbc:Amount></cac:AllowanceCharge>';
    const broken: Record<string, [content: string, error: string]> = {
      "abgelehnt.csv": [csv.replaceAll("RE-2026-0101", "RE-2026-0102").replace(/;7$/m, ";16"), ".positionen.2.ust"],
      "defekt.xml": [ubl.replace("2026-12-14", "14.12.2026"), "'14.12.2026' is not a valid value for 'date'"],
      "faellig-cii.xml": [cii.replace(/<ram:DueDateDateTime>.*<\/ram:DueDateDateTime>/s, ""), "correctly: no due date"],
      "faellig-ubl.xml": [ubl.replace(/<cbc:DueDate>.*<\/cbc:DueDate>/, ""), "correctly: no due date"],
      "fremd-cii.xml": [cii.replace(iban, foreignIban), `correctly: foreign IBAN ${foreignIban}`],
      "fremd-ubl.xml": [ubl.replace(iban, foreignIban), `correctly: foreign IBAN ${foreignIban}`],
      "gutschrift.xml": [cii.replace(">380<", ">381<"), "correctly: invoice type 381"],
      "mehrdeutig.csv": [csv.replace("480,00", "480.00"), "Cannot read '480.00' as a number"],
      "rabatt.xml": [ubl.replace("<cac:Item>", allowance + "<cac:Item>"), "correctly: AllowanceCharge false 88.79"],
      "reverse-charge-cii.xml": [cii.replaceAll("CategoryCode>S<", "CategoryCode>AE<"), "ApplicableTradeTax VAT AE 7"],
      "reverse-charge-ubl.xml": [ubl.replaceAll("<cbc:ID>S<", "<cbc:ID>AE<"), "ClassifiedTaxCategory AE 7 VAT"],
      "skonto-cii.xml": [cii.replace(terms, skonto), skonto],
      "skonto-ubl.xml": [ubl.replace(terms, skonto), skonto],
      "spalte.csv": [csv.replace(";Menge;", ";Anzahl;"), "menge"],
      "summe-cii.xml": [
        cii.replace("DuePayableAmount>336.9<", "DuePayableAmount>336.91<"),
        "total 336.9 instead of 336.91",
      ],
      "summe-ubl.xml": [ubl.replace(/(PayableAmount [^>]*>336.9)</, "$11<"), "total 336.9 instead of 336.91"],
      "waehrung.xml": [ubl.replace("Code>EUR<", "Code>USD<"), "correctly: currency USD"],
    };
    await Promise.all([
      ...Object.entries(broken).map(([file, [content]]) => writeFile(join(inbox, file), content)),
      // The net price already contains an allowance on the price
      writeFile(join(inbox, "preisrabatt.xml"), "\uFEFF" + ubl.replace("</cac:Price>", allowance + "</cac:Price>")),
      ...["erp.csv", "xrechnung-ubl.xml", "xrechnung-cii.xml"].map((file) =>
        copyFile(join(samples, file), join(inbox, file)),
      ),
    ]);
    await expect
      .poll(async () => (await readdir(done)).toSorted(), { timeout: 30_000 })
      .toEqual(["erp.csv", "excel.csv", "preisrabatt.xml", "xrechnung-cii.xml", "xrechnung-ubl.xml"]);
    await expect
      .poll(async () => (await readdir(failed)).toSorted(), { timeout: 30_000 })
      .toEqual(Object.keys(broken).flatMap((file) => [file, `${file}.error.txt`]));
    await Promise.all(
      Object.entries(broken).map(async ([file, [, error]]) =>
        expect(await readFile(join(failed, `${file}.error.txt`), "utf8")).toContain(error),
      ),
    );

    const duplicate = await request.post(webhook, { headers: json, data: portal });
    expect(duplicate.status()).toBe(200);
    expect(await duplicate.json()).toEqual({ duplicate: true });
    await copyFile(join(samples, "erp.csv"), join(inbox, "erp-erneut.csv"));
    await expect.poll(() => readdir(done), { timeout: 30_000 }).toContain("erp-erneut.csv");

    const invalid = await request.post(webhook, {
      headers: json,
      data: portal.replace('"vatRate": 19', '"vatRate": 16'),
    });
    expect(invalid.status()).toBe(422);
    expect(invalid.headers()).not.toHaveProperty("x-api-key");
    expect((await invalid.json()).details).toContainEqual(expect.objectContaining({ property: ".positionen.0.ust" }));

    const audit = await page.request.get(neoreport + "/api/v1/admin/audit", {
      params: { q: key.id, action: "batch.create", channel: "api", limit: 100 },
    });
    const entries: { outcome: string; objectId: string | null }[] = (await audit.json()).entries;
    expect(entries.filter((entry) => entry.outcome === "failed")).toHaveLength(3);
    const batchIds = entries.flatMap((entry) => (entry.outcome === "succeeded" && entry.objectId) || []);
    expect(batchIds).toHaveLength(6);
    expect(batchIds).toContain(portalBatch);

    const payloads = await Promise.all(
      batchIds.map(async (batchId) => {
        expect(camel.log()).toContain(`result=accepted batchId=${batchId}`);
        const batch = `${neoreport}/api/v1/batches/${batchId}`;
        await expect
          .poll(
            async () => {
              const { target, items } = await (await request.get(batch, { headers })).json();
              return [target, items[0].status, items[0].error];
            },
            { timeout: 60_000 },
          )
          .toEqual(["download", "succeeded", null]);
        const { items } = await (await request.get(batch, { headers })).json();
        const pdf = await request.get(`${batch}/items/${items[0].id}/pdf`, { headers });
        return (await extractEnvelope(await pdf.body()))?.payload as {
          rechnung: { nummer: string };
          positionen: { einzelpreis: number }[];
        };
      }),
    );
    expect(payloads.map((payload) => payload.rechnung.nummer).toSorted()).toEqual([
      "RE-2026-0101",
      "RE-2026-0103",
      "RE-2026-0110",
      "RE-2026-0110",
      "RE-2026-0110",
      "WEB-2026-0815",
    ]);
    const [xrechnung, ...others] = payloads.filter((payload) => payload.rechnung.nummer === "RE-2026-0110");
    expect(others).toEqual([xrechnung, xrechnung]);
    expect(xrechnung).toMatchObject({
      rechnung: { datum: "2026-12-14", leistung_von: "2026-01-01", leistung_bis: "2026-12-31" },
      konditionen: {
        zahlungsziel_tage: 30,
        bemerkung: `Es gelten unsere Allgemeinen Geschäftsbedingungen.\n\n${terms}`,
      },
    });
    const fromExcel = payloads.find((payload) => payload.rechnung.nummer === "RE-2026-0103");
    expect(fromExcel?.positionen.map(({ einzelpreis }) => einzelpreis)).toEqual([1480, 78.5, 39.9]);
    expect(camel.log()).toContain("source=erp-csv file=erp-erneut.csv result=duplicate");
    expect(camel.log()).not.toContain("Hofmann Bau");

    await page.goto(`${neoreport}/verwaltung/protokoll?zeitraum=alle&q=${portalBatch}`);
    const row = page.getByRole("table", { name: "Protokolleinträge" }).locator("tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Auftrag erstellt");
    await expect(row).toContainText("API");
    await capturePrMedia(page, "camel-protokoll");
  } finally {
    starting.close();
    gate.close();
    await camel.remove();
  }
});
