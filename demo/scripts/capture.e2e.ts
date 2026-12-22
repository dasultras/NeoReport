import { execFileSync } from "node:child_process";
import { mkdir, rename, stat } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { invoice } from "../../e2e/fixtures";
import { paperlessCredentials, paperlessUrl } from "../../e2e/paperless";
import { dvelopAppPath, fakeDvelopUrl } from "../../e2e/playwright.config";
import { fakeSessions } from "../../packages/adapter-dvelop/src/fake-dvelop";

const size = { width: 1920, height: 1080 };
const footage = new URL("../public/footage/", import.meta.url);

test.use({ viewport: size, locale: "de-DE", timezoneId: "Europe/Berlin", serviceWorkers: "block" });

async function record(page: Page, name: string, action: () => Promise<void>) {
  await test.step(name, async () => {
    const webm = test.info().outputPath(`${name}.webm`);
    const mp4 = test.info().outputPath(`${name}.mp4`);
    await mkdir(footage, { recursive: true });
    await page.screencast.start({ path: webm, fps: 30, size, quality: 95 });
    try {
      await action();
    } finally {
      await page.screencast.stop();
    }

    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      webm,
      "-an",
      "-vf",
      "fps=30",
      "-c:v",
      "libx264",
      "-crf",
      "17",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      mp4,
    ]);
    const target = new URL(`${name}.mp4`, footage);
    await rename(mp4, target);
    expect((await stat(target)).size).toBeGreaterThan(0);
  });
}

test("records the NeoReport demo scenes from development fixtures", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(`${invoice.rechnung.datum}T10:00:00Z`));
  await page.goto("/");
  const sso = page.getByRole("button", { name: "Mit Single Sign-on anmelden" });
  await expect(sso).toBeVisible();
  await record(page, "login", async () => {
    await sso.hover();
    await page.waitForTimeout(1500);
    await sso.click();
    await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
    await page.waitForTimeout(1700);
  });

  const template = page.getByRole("link").filter({ has: page.getByRole("heading", { name: "Rechnung", exact: true }) });
  const customer = page.getByLabel("Firma oder Name");
  await record(page, "list", async () => {
    await template.hover();
    await page.waitForTimeout(1750);
    await template.click();
    await expect(customer).toBeVisible();
    await page.waitForTimeout(550);
  });

  await record(page, "invoice-customer", async () => {
    async function type(label: string, value: string) {
      await page.waitForTimeout(540);
      await page.getByRole("textbox", { name: label }).pressSequentially(value, { delay: 62 });
    }
    await type("Firma oder Name", invoice.kunde.name);
    await type("Straße und Hausnummer", invoice.kunde.strasse);
    await type("PLZ", invoice.kunde.plz);
    await type("Ort", invoice.kunde.ort);
    await page.waitForTimeout(950);
  });

  const next = page.getByRole("button", { name: "Weiter", exact: true });
  const description = page.getByLabel("Beschreibung");
  await record(page, "invoice-number", async () => {
    await page.waitForTimeout(650);
    await next.click();
    await page.waitForTimeout(650);
    await page.getByLabel("Rechnungsnummer").pressSequentially(invoice.rechnung.nummer, { delay: 62 });
    await page.waitForTimeout(550);
    await page.getByLabel("Rechnungsdatum").fill(invoice.rechnung.datum);
    await next.click();
    await expect(description).toBeVisible();
    await page.waitForTimeout(750);
  });

  const preview = page.getByRole("img", { name: /^Vorschau:/ });
  await record(page, "invoice-position", async () => {
    await page.waitForTimeout(650);
    await description.pressSequentially("Wartung der Heizungsanlage", { delay: 58 });
    await expect(preview).toBeVisible();
    await page.waitForTimeout(1300);
    await page.getByLabel("Einzelpreis netto in Euro").pressSequentially("480,50", { delay: 75 });
    await preview.hover();
    await page.waitForTimeout(2600);
  });

  const store = page.getByRole("button", { name: "Im DMS ablegen" }).first();
  await record(page, "store", async () => {
    await store.hover();
    await page.waitForTimeout(1150);
    await store.click();
    await page.waitForTimeout(530);
  });
  const open = page.getByRole("link", { name: "Im DMS öffnen" });
  await expect(open).toBeVisible({ timeout: 90_000 });
  await record(page, "store-result", async () => {
    await page.waitForTimeout(2500);
    await open.hover();
    await page.waitForTimeout(1650);
  });

  const documentUrl = new URL((await open.getAttribute("href")) ?? "", paperlessUrl);
  expect(documentUrl.origin).toBe(new URL(paperlessUrl).origin);
  expect(documentUrl.pathname).toMatch(/^\/documents\/\d+\/details\/?$/);
  const paperless = await context.newPage();
  await paperless.goto(documentUrl.href);
  await paperless.locator("#inputUsername").fill(paperlessCredentials.username);
  await paperless.locator("#inputPassword").fill(paperlessCredentials.password);
  await paperless.locator("#inputPassword").press("Enter");
  await paperless.waitForURL(documentUrl.href);
  const issued = paperless.getByText("Ausstellungsdatum", { exact: true });
  await expect(issued).toBeVisible();
  await record(paperless, "paperless", async () => {
    await page.waitForTimeout(850);
    await issued.hover();
    await page.waitForTimeout(1600);
    await paperless.getByText("Korrespondent", { exact: true }).hover();
    await page.waitForTimeout(3200);
  });
  await paperless.close();

  const admin = fakeDvelopUrl + dvelopAppPath + "/verwaltung";
  await context.addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
  await page.goto(admin + "/vorlagen");
  const table = page.getByRole("table", { name: "Vorlagen" });
  await expect(table).toBeVisible();
  await record(page, "admin-vorlagen", async () => {
    await page.waitForTimeout(1200);
    await table.locator("tbody tr").first().hover();
    await page.waitForTimeout(4650);
  });

  await page.goto(admin + "/zugaenge");
  const access = page.getByRole("heading", { level: 1, name: "Zugänge" });
  await expect(access).toBeVisible();
  await record(page, "admin-zugaenge", async () => {
    await page.waitForTimeout(1400);
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(4400);
  });

  await page.goto("/serienbrief");
  await page.getByLabel("Vorlage").selectOption("demo/rechnung");
  const examples = page.getByRole("button", { name: "Beispieldaten einfügen" });
  await record(page, "serienbrief", async () => {
    await page.waitForTimeout(2250);
    await examples.click();
    await expect(page.getByLabel("Empfänger als JSON-Array")).toHaveValue(/RE-2026-0042/);
    await page.waitForTimeout(5300);
  });

  const pdf = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(pdf.ok()).toBe(true);
  await page.goto("/import");
  const upload = page.locator('input[type="file"]');
  await record(page, "import", async () => {
    await page.waitForTimeout(2100);
    await upload.setInputFiles({ name: "rechnung.pdf", mimeType: "application/pdf", buffer: await pdf.body() });
    await expect(page.getByText("Eingaben gültig")).toBeVisible();
    await page.waitForTimeout(6700);
  });
});
