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
    id: expect.any(String),
    name: "Alice Example",
    email: "alice@neoreport.local",
    role: "member",
    roles: ["member"],
    permissions: [],
    sessionSource: "oidc",
    canReview: true,
    organization: expect.objectContaining({ slug: "neoreport" }),
  });

  await page.getByRole("button", { name: /^Benutzermenü/ }).click();
  await page.getByRole("menuitem", { name: "Abmelden" }).click();
  await expect(signIn).toBeVisible();
  await expect(page).toHaveURL(/\/anmelden$/);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

test("asks for confirmation after OIDC without sending the setup secret through the provider", async ({ page }) => {
  const token = "b".repeat(64);
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await page.goto("/anmelden#setup=" + token);
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByText(/alice@neoreport.local/)).toBeVisible();
  expect(urls.some((url) => url.includes(token))).toBe(false);
  await page.getByRole("button", { name: "Als ersten Admin einrichten" }).click();
  await expect(page.getByRole("alert")).toContainText("Einrichtung fehlgeschlagen");
  expect((await (await page.request.get("/api/v1/me")).json()).role).toBe("member");
});

test("asks the server again after a failed start instead of showing the sign-in page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  await page.route("**/api/v1/me", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await page.reload();
  await expect(page.getByText("Deine Anmeldung konnte nicht geprüft werden.")).toBeVisible();
  await page.unrouteAll();
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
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

test("keeps a long MCP client identity readable and allows retrying a failed denial", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const page = await context.newPage();
    const clientId = `mcp-client-${"7f3a9c1e".repeat(12)}`;
    const clientName = "Vorlagenpflege".repeat(8);
    await page.route("**/api/auth/oauth2/public-client?*", (route) =>
      route.fulfill({ json: { client_name: clientName } }),
    );
    const { promise: pendingRequest, resolve: releaseRequest } = Promise.withResolvers<void>();
    await page.route("**/api/auth/oauth2/consent", async (route) => {
      await pendingRequest;
      await route.fulfill({ status: 400, json: { message: "Internal consent error" } });
    });

    await page.goto(`/zugriff?client_id=${clientId}&sig=fixture`);
    const main = page.getByRole("main");
    const heading = main.getByRole("heading", { name: `${clientName} möchte auf NeoReport zugreifen` });
    await expect(heading).toBeFocused();
    await expect(page).toHaveTitle("MCP-Zugriff erlauben · NeoReport");
    await expect(main.getByText(clientId, { exact: true })).toBeVisible();
    expect(await page.locator("html").evaluate((root) => root.scrollWidth <= root.clientWidth)).toBe(true);

    const allow = main.getByRole("button", { name: "Erlauben" });
    const deny = main.getByRole("button", { name: "Ablehnen" });
    await page.keyboard.press("Tab");
    await expect(allow).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(deny).toBeFocused();
    const request = page.waitForRequest("**/api/auth/oauth2/consent");
    try {
      await page.keyboard.press("Enter");
      const waiting = main.getByRole("button", { name: "Wird abgelehnt…" });
      await expect(waiting).toBeFocused();
      await expect(waiting).toHaveAttribute("aria-busy", "true");
      await expect(waiting).toBeDisabled();
      await expect(allow).toBeDisabled();
      expect((await request).postDataJSON()).toEqual({
        accept: false,
        oauth_query: `client_id=${clientId}&sig=fixture`,
      });
    } finally {
      releaseRequest();
    }

    await expect(main.getByRole("alert")).toContainText("Das hat nicht geklappt.");
    await expect(main.getByRole("alert")).toContainText("Starte die Anmeldung in der Anwendung noch einmal.");
    await expect(deny).toBeEnabled();
    await expect(deny).toBeFocused();

    const callback = new URL("/agent-callback?error=access_denied", page.url()).href;
    await page.route(callback, (route) => route.fulfill({ body: "Callback fixture" }));
    await page.route("**/api/auth/oauth2/consent", (route) => route.fulfill({ json: { url: callback } }), { times: 1 });
    await deny.click();
    await expect(page).toHaveURL(callback);
  } finally {
    await context.close();
  }
});
