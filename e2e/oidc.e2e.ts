import { expect, test } from "@playwright/test";
import { dvelopAppPath, fakeDvelopUrl } from "./playwright.config";
import { capturePrMedia } from "./pr-media";

test("proves a second OIDC login through the gateway before enabling activation", async ({ context, page }) => {
  const base = fakeDvelopUrl + dvelopAppPath;
  await context.addCookies(JSON.parse(process.env.E2E_ADMIN_COOKIES!));
  await page.goto(base + "/verwaltung/zugaenge");
  const route = base + "/api/v1/admin/oidc";
  const settings = await (await page.request.get(route)).json();
  if (settings.locked) {
    await expect(page.getByText("Durch Umgebungsvariablen festgelegt")).toBeVisible();
    await expect(page.getByRole("button", { name: "Anbieter wechseln" })).toHaveCount(0);
    return;
  }
  await page.getByRole("button", { name: "Anbieter wechseln" }).click();
  await page.getByLabel("Issuer-URL").fill(settings.issuer);
  await page.getByLabel("Client-ID").fill(settings.clientId);
  await page.getByRole("button", { name: "Wechsel vorbereiten" }).click();
  try {
    await expect(page.getByRole("button", { name: "Anbieter aktivieren" })).toBeDisabled();
    await page.getByRole("button", { name: "Neues Konto verknüpfen" }).click();
    await page.getByRole("button", { name: "Beim neuen Anbieter anmelden" }).click();
    await page.locator("input[name=username]").fill("neoreport-dev-alice");
    await page
      .locator("textarea[name=claims]")
      .fill(JSON.stringify({ name: "Alice Example", email: "alice@neoreport.local", email_verified: true }));
    await page.getByRole("button", { name: "Sign-in" }).click();
    await expect(page.getByRole("button", { name: "Anbieter aktivieren" })).toBeEnabled();
    await capturePrMedia(page, "oidc-wechsel");
    await page.getByRole("button", { name: "Wechsel abbrechen" }).click();
    await expect(page.getByRole("button", { name: "Anbieter wechseln" })).toBeVisible();
  } finally {
    const { pending } = await (await page.request.get(route)).json();
    if (pending) await page.request.post(route, { data: { cancel: pending.id } });
  }
});

test("lets admins share the provisioned OIDC target without activating or editing it", async ({ context, page }) => {
  await context.addCookies(JSON.parse(process.env.E2E_ADMIN_COOKIES!));
  const pending = {
    id: crypto.randomUUID(),
    issuer: "https://login.example.org",
    clientId: "neoreport",
    linked: 3,
    verified: false,
  };
  await page.route("**/api/v1/admin/oidc", (route) =>
    route.fulfill({ json: { issuer: "https://sso.example.org", clientId: "old", locked: true, pending } }),
  );
  await page.goto(fakeDvelopUrl + dvelopAppPath + "/verwaltung/zugaenge");
  await expect(page.getByText("Durch Umgebungsvariablen festgelegt")).toBeVisible();
  await expect(page.getByText(/Aktivierung erfolgt beim Deployment/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Anbieter (wechseln|aktivieren)|Wechsel abbrechen/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Link kopieren" })).toBeVisible();
  await capturePrMedia(page, "oidc-bereitgestellt");
  await page.getByRole("button", { name: "Neues Konto verknüpfen" }).click();
  await expect(page).toHaveURL(new RegExp("anmelden[?]oidc=" + pending.id));
});
