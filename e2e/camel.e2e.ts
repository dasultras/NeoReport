import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeSessions } from "../packages/adapter-dvelop/src/fake-dvelop";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { dvelopAppPath, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

const camelImage = "apache/camel-jbang:4.24.0";
const camelDir = join(import.meta.dirname, "../camel");
const samples = join(camelDir, "samples");
const neoreport = fakeDvelopUrl + dvelopAppPath;
const camelPort = Number(new URL(fakeDvelopUrl).port) + 1;
const webhook = `http://127.0.0.1:${camelPort}/rechnungen`;
const json = { "content-type": "application/json" };

test("imports CSV, JSON and both XRechnung syntaxes through Apache Camel", async ({ browser, request }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext();
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  const page = await context.newPage();
  const created = await page.request.post(neoreport + "/api/v1/admin/api-keys", {
    data: { name: "Apache Camel " + Date.now(), scope: "batch" },
  });
  expect(created.status()).toBe(201);
  const { key, secret } = await created.json();
  const headers = { "x-api-key": secret };

  const data = await mkdtemp(join(tmpdir(), "neoreport-camel-"));
  const inbox = join(data, "inbox");
  const done = join(inbox, "done");
  const failed = join(inbox, "failed");
  await mkdir(done, { recursive: true });
  await mkdir(failed);
  // WHY: the container user of the image is not the user running the tests
  await Promise.all([data, inbox, done, failed].map((dir) => chmod(dir, 0o777)));
  const name = "neoreport-camel-e2e-" + Date.now();
  const camel = spawn("docker", [
    "run",
    "--rm",
    "--name",
    name,
    "--network",
    "host",
    "-v",
    `${camelDir}:/camel:ro`,
    "-v",
    `${data}:/data`,
    "-w",
    "/camel",
    "-e",
    "IMPORT_DIR=/data",
    "-e",
    `NEOREPORT_URL=${neoreport}`,
    "-e",
    `NEOREPORT_API_KEY=${secret}`,
    camelImage,
    "run",
    "neoreport.camel.yaml",
    `--port=${camelPort}`,
  ]);
  let log = "";
  camel.stdout.on("data", (chunk) => (log += chunk));
  camel.stderr.on("data", (chunk) => (log += chunk));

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
    const accepted = await request.post(webhook, { headers: json, data: portal });
    expect(accepted.status()).toBe(202);
    const portalBatch: string = (await accepted.json()).batchId;

    const ubl = await readFile(join(samples, "xrechnung-ubl.xml"), "utf8");
    const csv = await readFile(join(samples, "erp.csv"), "utf8");
    await writeFile(join(inbox, "defekt.xml"), ubl.replace("2016-04-04", "04.04.2016"));
    await writeFile(
      join(inbox, "abgelehnt.csv"),
      csv.replaceAll("RE-2026-0101", "RE-2026-0102").replace(/;7$/m, ";16"),
    );
    await Promise.all(
      ["erp.csv", "xrechnung-ubl.xml", "xrechnung-cii.xml"].map((file) =>
        copyFile(join(samples, file), join(inbox, file)),
      ),
    );
    await expect
      .poll(async () => (await readdir(done)).toSorted(), { timeout: 30_000 })
      .toEqual(["erp.csv", "xrechnung-cii.xml", "xrechnung-ubl.xml"]);
    await expect
      .poll(async () => (await readdir(failed)).toSorted(), { timeout: 30_000 })
      .toEqual(["abgelehnt.csv", "abgelehnt.csv.error.txt", "defekt.xml", "defekt.xml.error.txt"]);
    const rejected = await readFile(join(failed, "abgelehnt.csv.error.txt"), "utf8");
    expect(rejected).toContain("statusCode: 422");
    expect(rejected).toContain(".positionen.2.ust");
    expect(await readFile(join(failed, "defekt.xml.error.txt"), "utf8")).toContain(
      "'04.04.2016' is not a valid value for 'date'",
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
    expect(entries.filter((entry) => entry.outcome === "failed")).toHaveLength(2);
    const batchIds = entries.flatMap((entry) => (entry.outcome === "succeeded" && entry.objectId) || []);
    expect(batchIds).toHaveLength(4);
    expect(batchIds).toContain(portalBatch);

    const payloads = await Promise.all(
      batchIds.map(async (batchId) => {
        expect(log).toContain(`result=accepted batchId=${batchId}`);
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
        return (await extractEnvelope(await pdf.body()))?.payload as { rechnung: { nummer: string } };
      }),
    );
    expect(payloads.map((payload) => payload.rechnung.nummer).toSorted()).toEqual([
      "123456XX",
      "123456XX",
      "RE-2026-0101",
      "WEB-2026-0815",
    ]);
    const [fromUbl, fromCii] = payloads.filter((payload) => payload.rechnung.nummer === "123456XX");
    expect(fromUbl).toEqual(fromCii);
    expect(fromUbl).toMatchObject({ rechnung: { nummer: "123456XX", datum: "2016-04-04" } });
    expect(log).toContain("source=erp-csv file=erp-erneut.csv result=duplicate");
    expect(log).not.toContain("Hofmann Bau");

    await page.goto(`${neoreport}/verwaltung/protokoll?zeitraum=alle&q=${portalBatch}`);
    const row = page.getByRole("table", { name: "Protokolleinträge" }).locator("tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Auftrag erstellt");
    await expect(row).toContainText("API");
    await capturePrMedia(page, "camel-protokoll");
  } finally {
    await context.close();
    await new Promise((resolve) => spawn("docker", ["rm", "-f", name]).on("close", resolve));
    await rm(data, { recursive: true, force: true }).catch(() => undefined);
  }
});
