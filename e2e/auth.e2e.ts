import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test("signs in via single sign-on and signs out again", async ({ page }) => {
  const signIn = page.getByRole("button", { name: "Mit Single Sign-on anmelden" });
  await page.goto("/");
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
