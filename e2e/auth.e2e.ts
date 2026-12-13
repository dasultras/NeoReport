import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test("signs in via single sign-on and signs out again", async ({ page }) => {
  const signIn = page.getByRole("button", { name: "Mit Single Sign-on anmelden" });
  await page.goto("/");
  await expect(page).toHaveURL(/\/anmelden$/);
  await expect(page).toHaveTitle("Anmelden · NeoReport");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "NeoReport" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: "Zum Inhalt springen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await expect(page).toHaveURL(/\/anmelden$/);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);

  await signIn.click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await capturePrMedia(page, "angemeldet");
  expect(await (await page.request.get("/api/v1/me")).json()).toEqual({
    name: "Alice Example",
    email: "alice@neoreport.local",
    role: "member",
    sessionSource: "oidc",
    organization: expect.objectContaining({ slug: "neoreport" }),
  });

  await page.getByRole("button", { name: /^Benutzermenü/ }).click();
  await page.getByRole("menuitem", { name: "Abmelden" }).click();
  await expect(signIn).toBeVisible();
  await expect(page).toHaveURL(/\/anmelden$/);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

test("shows a sign-in error and keeps the sign-in button focused during a retry", async ({ page }) => {
  const { promise: pendingRequest, resolve: releaseRequest } = Promise.withResolvers<void>();
  await page.route("**/api/auth/sign-in/social", async (route) => {
    await pendingRequest;
    await route.fulfill({ status: 400, json: { message: "Internal provider error" } });
  });
  await page.goto("/anmelden?error=access_denied");

  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Die Anmeldung hat nicht geklappt.");
  await expect(alert).toContainText("Versuch es noch einmal.");
  await expect(page.getByText("access_denied")).toHaveCount(0);

  try {
    await page.keyboard.press("Tab");
    const signIn = page.getByRole("button", { name: "Mit Single Sign-on anmelden" });
    await expect(signIn).toBeFocused();
    await page.keyboard.press("Enter");
    const waiting = page.getByRole("button", { name: "Weiterleitung…" });
    await expect(waiting).toBeFocused();
    await expect(waiting).toBeDisabled();
    await expect(waiting).toHaveAttribute("aria-busy", "true");
    await expect(alert).toHaveCount(0);
  } finally {
    releaseRequest();
  }

  await expect(alert).toContainText("Die Anmeldung hat nicht geklappt.");
  await expect(page.getByRole("button", { name: "Mit Single Sign-on anmelden" })).toBeFocused();
  await expect(page.getByText("Internal provider error")).toHaveCount(0);
});
