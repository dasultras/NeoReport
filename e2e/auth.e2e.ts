import { expect, test } from "@playwright/test";

test("signs in via single sign-on and signs out again", async ({ page }) => {
  const signIn = page.getByRole("button", { name: "Mit Single Sign-on anmelden" });
  await page.goto("/");
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);

  await signIn.click();
  await expect(page.getByText("Angemeldet als Alice Example")).toBeVisible();
  expect(await (await page.request.get("/api/v1/me")).json()).toEqual({
    name: "Alice Example",
    email: "alice@neoreport.local",
  });

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(signIn).toBeVisible();
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});
