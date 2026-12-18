import { expect, test } from "@playwright/test";
import { invoice } from "./fixtures";

test("lists templates and renders an invoice as PDF", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();

  expect(await (await page.request.get("/api/v1/templates")).json()).toContainEqual(
    expect.objectContaining({ id: "rechnung", title: "Rechnung" }),
  );
  expect(await (await page.request.get("/api/v1/templates/demo/rechnung/schema")).json()).toMatchObject({
    title: "Rechnung",
  });

  const pdf = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: invoice },
  });
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const invalid = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "rechnung", payload: {} },
  });
  expect(invalid.status()).toBe(422);
  const unknown = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "nope", payload: {} },
  });
  expect(unknown.status()).toBe(404);
});

test("serves repository files and fonts for the browser preview", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();

  expect(await (await page.request.get("/api/v1/fonts/demo")).json()).toContain("fonts/FiraSans-Regular.ttf");
  const main = await page.request.get("/api/v1/repo/demo/rechnung/templates/rechnung/main.typ");
  expect(main.status()).toBe(200);
  expect(await main.text()).toContain("@corp/design");
  expect((await page.request.get("/api/v1/repo/demo/rechnung/.github/workflows/ci.yml")).status()).toBe(404);
  expect((await page.request.get("/api/v1/repo/demo/rechnung/templates/../.git/config")).status()).toBe(404);

  const letter = await page.request.get("/api/v1/templates/demo/brief");
  expect(letter.status()).toBe(200);
  const detail = await letter.json();
  expect(detail).toMatchObject({
    path: "templates/50/Übungen/Geschäftsbrief",
    schema: { "x-template-id": "brief" },
    example: expect.any(Object),
  });
  const pdf = await page.request.post("/api/v1/render", {
    data: { templateRepoId: "demo", templateId: "brief", payload: detail.example },
  });
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
});
