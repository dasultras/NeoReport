import { type Page, test } from "@playwright/test";

export async function capturePrMedia(page: Page, name: string) {
  if (process.env.CAPTURE_PR_MEDIA !== "1") return;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error("PR media names must use kebab-case");

  await page.screenshot({
    path: test.info().outputPath(`pr-media-${name}.png`),
    animations: "disabled",
    fullPage: true,
  });
}
