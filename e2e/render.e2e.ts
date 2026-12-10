import { expect, test } from "@playwright/test";

const invoice = {
  kunde: { name: "Hofmann Bau GmbH", strasse: "Am Werkhof 7", plz: "54321", ort: "Beispielstadt" },
  rechnung: { nummer: "RE-2026-0001", datum: "2026-12-10" },
  positionen: [{ beschreibung: "Wartung", menge: 1, einheit: "Pauschal", einzelpreis: 480, ust: 19 }],
};

test("lists templates and renders an invoice as PDF", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByText("Angemeldet als Alice Example")).toBeVisible();

  expect(await (await page.request.get("/api/v1/templates")).json()).toContainEqual(
    expect.objectContaining({ id: "rechnung", title: "Rechnung" }),
  );
  expect(await (await page.request.get("/api/v1/templates/rechnung/schema")).json()).toMatchObject({
    title: "Rechnung",
  });

  const pdf = await page.request.post("/api/v1/render", { data: { templateId: "rechnung", payload: invoice } });
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const invalid = await page.request.post("/api/v1/render", { data: { templateId: "rechnung", payload: {} } });
  expect(invalid.status()).toBe(422);
  const unknown = await page.request.post("/api/v1/render", { data: { templateId: "nope", payload: {} } });
  expect(unknown.status()).toBe(404);
});
