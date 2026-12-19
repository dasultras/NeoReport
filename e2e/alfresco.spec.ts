import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { invoice } from "./fixtures";
import { capturePrMedia } from "./pr-media";

const admin = { Authorization: `Basic ${btoa("admin:admin")}` };
const storePath = "/api/v1/dms/store";
const aca = "http://localhost:8080";
const nodes = `${aca}/alfresco/api/-default-/public/alfresco/versions/1/nodes`;

async function customer(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${nodes}/-root-`, {
    params: { relativePath: "NeoReport/Example GmbH" },
    headers: admin,
  });
  expect(response.status()).toBe(200);
  return (await response.json()).entry.id;
}

async function login(page: Page, user: string) {
  await page.locator("#username").fill(user);
  await page.locator("#password").fill(user);
  await page.locator("#kc-login").click();
}

test("creates a customer invoice, restores internal fields and rejects a stale version", async ({
  page: folder,
  context,
}) => {
  const parentId = await customer(folder.request);
  await folder.goto(`${aca}/#/repository/${parentId}`);
  await login(folder, "writer");
  await folder.getByRole("button", { name: "Inhalt erstellen" }).click();
  const create = folder.getByRole("menuitem", { name: "Mit NeoReport erstellen" });
  await create.hover();
  await capturePrMedia(folder, "alfresco-erstellen");
  const [page] = await Promise.all([context.waitForEvent("page"), create.click()]);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByText(/Alfresco-Ordner.*Example GmbH/)).toBeVisible();
  await page.getByRole("searchbox").fill("Rechnung");
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await expect(page.getByLabel("Firma oder Name")).toHaveValue("Example GmbH");
  await expect(page.getByLabel("Kundennummer")).toHaveValue("K-1001");
  const preview = page.getByRole("region", { name: "Vorschauseite" });
  await expect(preview.getByRole("button", { name: "Firma oder Name bearbeiten" }).first()).toBeVisible();
  await capturePrMedia(page, "alfresco-kundendaten");
  await page.getByLabel("Straße und Hausnummer").fill(invoice.kunde.strasse);
  await page.getByLabel("PLZ").fill(invoice.kunde.plz);
  await page.getByLabel("Ort *", { exact: true }).fill(invoice.kunde.ort);
  const next = page.getByRole("button", { name: "Weiter" });
  await next.click();
  await page.getByLabel("Rechnungsnummer").fill(`RE-${Date.now()}`);
  await page.getByLabel("Rechnungsdatum").fill(invoice.rechnung.datum);
  await expect(page.getByLabel("Kostenstelle")).toHaveValue("1000");
  await page.getByLabel("Kostenstelle").fill("4711");
  await next.click();
  await page.getByLabel("Beschreibung").fill("Wartung");
  const previous = await preview.getAttribute("src");
  await page.getByLabel("Einzelpreis netto in Euro").fill("480,50");
  await expect(preview).not.toHaveAttribute("src", previous ?? "");
  const save = page.getByRole("button", { name: "In Alfresco ablegen" }).first();
  await save.hover();
  await capturePrMedia(page, "alfresco-rechnung");
  await page.route(
    `**${storePath}`,
    async (route) => {
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(201);
      await route.abort();
    },
    { times: 1 },
  );
  await Promise.all([page.waitForEvent("requestfailed", (request) => request.url().endsWith(storePath)), save.click()]);
  const [created] = await Promise.all([page.waitForResponse(`**${storePath}`), save.click()]);
  expect(created.status(), await created.text()).toBe(200);
  const { renderId, objectId, versionId } = await created.json();
  expect(versionId).toBeTruthy();
  await expect(page.getByRole("link", { name: "Im DMS öffnen" })).toHaveAttribute("href", new RegExp(objectId));
  const original = created.request().postDataJSON();
  const info = await page.request.get(`${nodes}/${objectId}`, {
    headers: admin,
  });
  const { entry } = await info.json();
  expect(entry).toMatchObject({
    parentId,
    createdByUser: { id: "writer" },
    properties: {
      "nr:renderId": renderId,
      "nr:costCenter": "4711",
      "nr:templateRepoId": "demo",
      "nr:templateId": "rechnung",
    },
  });
  await expect(page.getByText(entry.name, { exact: true })).toBeVisible();
  await folder.goto(`${aca}/#/repository/${parentId}`);
  const row = folder.getByRole("row", { name: entry.name });
  await row.click();
  await expect(folder.getByRole("button", { name: "In NeoReport bearbeiten" })).toBeVisible();
  await row.click({ button: "right" });
  await expect(folder.getByRole("menuitem", { name: "In NeoReport bearbeiten" })).toBeVisible();
  await capturePrMedia(folder, "alfresco-kontextmenue");
  await folder.keyboard.press("Escape");
  const [viewer] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("link", { name: "Im DMS öffnen" }).click(),
  ]);
  const edit = "In NeoReport bearbeiten";
  const editButton = viewer.getByRole("button", { name: edit }).last();
  await editButton.hover();
  await capturePrMedia(viewer, "alfresco-viewer");
  const [editor] = await Promise.all([context.waitForEvent("page"), editButton.click()]);
  await expect(editor).toHaveURL(new RegExp(`dmsObjectId=${objectId}`));
  const continueEdit = editor.getByRole("button", { name: "Weiter" });
  await expect(editor.getByLabel("Straße und Hausnummer")).toHaveValue(invoice.kunde.strasse);
  await continueEdit.click();
  await expect(editor.getByLabel("Kostenstelle")).toHaveValue("4711");
  await editor.getByLabel("Kostenstelle").clear();
  await continueEdit.click();
  await editor.getByLabel("Beschreibung").fill("Wartung und Prüfung");
  const concurrent = await context.newPage();
  await concurrent.goto(`/alfresco/${objectId}`);
  await expect(concurrent.getByLabel("Straße und Hausnummer")).toHaveValue(invoice.kunde.strasse);
  const [updated] = await Promise.all([
    editor.waitForResponse(`**${storePath}`),
    editor.getByRole("button", { name: "Als neue Version ablegen" }).first().click(),
  ]);
  expect(updated.status(), await updated.text()).toBe(201);
  const saved = await updated.json();
  expect(saved.objectId).toBe(objectId);
  expect(saved.fileName).toBe(entry.name);
  expect(saved.versionId).not.toBe(versionId);
  await expect(editor.getByText(saved.versionId, { exact: true })).toBeVisible();
  await capturePrMedia(editor, "alfresco-version");
  const latest = await page.request.get(`${nodes}/${objectId}`, {
    headers: admin,
  });
  expect((await latest.json()).entry.properties["nr:costCenter"]).toBeUndefined();
  const retry = await page.request.post(storePath, { data: { ...original, renderId } });
  expect(await retry.json()).toMatchObject({ objectId, versionId });
  await concurrent.getByRole("button", { name: "Weiter" }).click();
  await concurrent.getByRole("button", { name: "Weiter" }).click();
  const [stale] = await Promise.all([
    concurrent.waitForResponse(`**${storePath}`),
    concurrent.getByRole("button", { name: "Als neue Version ablegen" }).first().click(),
  ]);
  expect(stale.status()).toBe(409);
  await expect(concurrent.getByText(/Das Ziel wurde geändert/)).toBeVisible();
  await capturePrMedia(concurrent, "alfresco-konflikt");
  const mismatch = await page.request.post(storePath, { data: { ...original, fileName: "unrelated.pdf" } });
  expect(mismatch.status()).toBe(404);
  const envelope = await page.request.get(`/api/v1/dms/objects/${objectId}/envelope`);
  expect((await envelope.json()).payload.positionen[0].beschreibung).toBe("Wartung und Prüfung");
  const cleanup = await page.request.delete(`${nodes}/${objectId}`, { headers: admin });
  expect(cleanup.status()).toBe(204);
});

test("Alfresco consumer cannot write, including via the API", async ({ page }) => {
  const parentId = await customer(page.request);
  await page.goto(`/?alfrescoFolder=${parentId}`);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await login(page, "reader");
  await page.getByRole("link", { name: /^Rechnung/ }).click();
  await expect(page.getByText(/Du kannst hier nur lesen/)).toBeVisible();
  await expect(page.getByRole("button", { name: "In Alfresco ablegen" })).toHaveCount(0);
  const rejected = await page.request.post(storePath, {
    data: { templateRepoId: "demo", templateId: "rechnung", parentId, payload: invoice },
  });
  expect(rejected.status()).toBe(403);
});
