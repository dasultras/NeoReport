import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test("cycles the color scheme and keeps an explicit choice after reload", async ({ page }) => {
  const toggle = page.getByRole("button", { name: "Darstellung" });
  const body = page.locator("body");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  await expect(toggle).toHaveAttribute("title", "Darstellung: System");
  await expect(body).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(body).toHaveCSS("background-color", "rgb(22, 22, 24)");

  await toggle.click();
  await expect(toggle).toHaveAttribute("title", "Darstellung: Hell");
  await expect(body).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await toggle.click();
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(toggle).toHaveAttribute("title", "Darstellung: Dunkel");
  await expect(body).toHaveCSS("background-color", "rgb(22, 22, 24)");
  await capturePrMedia(page, "farbschema-dunkel");

  await toggle.click();
  await expect(toggle).toHaveAttribute("title", "Darstellung: System");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  await expect(body).toHaveCSS("background-color", "rgb(255, 255, 255)");
});
