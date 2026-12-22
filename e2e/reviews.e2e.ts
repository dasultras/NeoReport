import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

test("a publisher reviews changed access and cannot publish an outdated submission", async ({ page }) => {
  const review = {
    repository: "demo",
    name: "Demo",
    authorId: "bob",
    authorName: "Bob Example",
    own: false,
    stale: false,
    branch: "mcp/rechnung",
    base: "efe612a8c0d94b6f2e1a7c35b9d04f81e6a2c7d3",
    sha: "bb85c2eed1af82cb88d6eb64563387d2a5130aed",
    paths: ["templates/Finanzen/rechnung/main.typ"],
    templates: [
      {
        id: "rechnung",
        title: "Rechnung",
        previousPath: "templates/rechnung",
        path: "templates/Finanzen/rechnung",
        before: { vertrieb: ["use"] },
        after: { finanzen: ["use", "edit"] },
      },
    ],
  };
  const next = {
    ...review,
    repository: "intern",
    name: "Intern",
    branch: "mcp/brief",
    sha: "5b2a9087e431f97ad29aed9a7a5a4bf0c7620eca",
    paths: ["templates/brief/main.typ"],
    templates: [
      {
        id: "brief",
        title: "Geschäftsbrief",
        path: "templates/brief",
        previousPath: "templates/brief",
        before: { team: ["use"] },
        after: null,
      },
    ],
  };
  let reviews = [review, next];
  await page.route("**/api/v1/template-reviews", (route) => route.fulfill({ json: { reviews } }));
  await page.route("**/api/v1/template-reviews/*", (route) => {
    const { publish } = route.request().postDataJSON();
    if (publish === review.sha) {
      review.stale = true;
      review.templates = [];
      return route.fulfill({ status: 409 });
    }
    if (publish !== next.sha) return route.fulfill({ status: 400 });
    reviews = [review];
    return route.fulfill({ status: 202, json: { sha: publish } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await page.getByRole("link", { name: "Prüfung" }).click();
  await expect(page.getByRole("link", { name: "Verwaltung" })).toHaveCount(0);
  const demo = page.getByRole("region", { name: "Demo" });
  await expect(demo.getByText("Bob Example", { exact: false })).toBeVisible();
  await expect(demo.getByText("templates/rechnung", { exact: false })).toBeVisible();
  await expect(demo.getByText("templates/Finanzen/rechnung/main.typ")).toBeVisible();
  await expect(demo.getByRole("row", { name: /vertrieb/ }).getByRole("cell")).toHaveText(["Nutzen", "–"]);
  await expect(demo.getByRole("row", { name: /finanzen/ }).getByRole("cell")).toHaveText(["–", "Nutzen, Bearbeiten"]);
  await capturePrMedia(page, "vorlagen-pruefung");
  await demo.getByRole("button", { name: "Veröffentlichen" }).click();
  await expect(demo.getByText("Veraltet", { exact: true })).toBeVisible();
  await expect(demo.getByRole("button", { name: "Veröffentlichen" })).toHaveCount(0);
  await page.getByRole("button", { name: "Schließen" }).click();
  await page.setViewportSize({ width: 390, height: 960 });
  await expect(page.getByRole("link", { name: "Prüfung" })).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await capturePrMedia(page, "vorlagen-pruefung-mobil");
  const intern = page.getByRole("region", { name: "Intern" });
  await expect(intern.getByText("Wird gelöscht")).toBeVisible();
  await expect(intern.getByRole("row", { name: /team/ }).getByRole("cell")).toHaveText(["Nutzen", "–"]);
  await expect(intern.getByRole("link", { name: /Beispiel-PDF/ })).toHaveCount(0);
  await intern.getByRole("button", { name: "Veröffentlichen" }).click();
  await expect(page.getByText(/In Git veröffentlicht/)).toBeVisible();
  await expect(intern).toHaveCount(0);
  await expect(demo).toBeVisible();
});
