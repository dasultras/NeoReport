import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { capturePrMedia } from "./pr-media";

const listTemplates = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "list_templates", arguments: { templateRepoId: "demo" } },
};

test("MCP clients discover the authorization server from a 401", async ({ request, baseURL }) => {
  const unauthorized = await request.post("/api/mcp", { data: listTemplates });
  expect(unauthorized.status()).toBe(401);
  expect(unauthorized.headers()["www-authenticate"]).toContain(
    `resource_metadata="${baseURL}/.well-known/oauth-protected-resource/api/mcp"`,
  );

  const resource = await request.get("/.well-known/oauth-protected-resource/api/mcp");
  expect(await resource.json()).toMatchObject({
    resource: `${baseURL}/api/mcp`,
    authorization_servers: [`${baseURL}/api/auth`],
  });
  const server = await request.get("/.well-known/oauth-authorization-server/api/auth");
  expect(await server.json()).toMatchObject({
    issuer: `${baseURL}/api/auth`,
    authorization_endpoint: `${baseURL}/api/auth/oauth2/authorize`,
    client_id_metadata_document_supported: true,
  });
});

test("an agent signs in via single sign-on, gets consent and calls a tool", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  await page.goto("/anmelden");
  await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
  await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
  const redirectUri = `${baseURL}/agent-callback`;
  const created = await page.request.post("/api/auth/oauth2/create-client", {
    data: {
      client_name: "Test-Agent",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      application_type: "native",
    },
    headers: { Origin: baseURL! },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { client_id: clientId } = await created.json();

  const agent = await (await browser.newContext()).newPage();
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid templates:edit",
    state: "state-1",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${baseURL}/api/mcp`,
  });
  await agent.goto(`/api/auth/oauth2/authorize?${authorize}`);
  await expect(agent).toHaveURL(/\/anmelden\?/);
  await agent.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();

  await expect(agent).toHaveURL(/\/zugriff\?/);
  await expect(agent.getByRole("heading", { name: "Test-Agent möchte auf NeoReport zugreifen" })).toBeVisible();
  await capturePrMedia(agent, "mcp-zugriff");
  await agent.getByRole("button", { name: "Erlauben" }).click();

  await agent.waitForURL(/\/agent-callback\?/);
  const callback = new URL(agent.url());
  expect(callback.searchParams.get("state")).toBe("state-1");
  const token = await request.post("/api/auth/oauth2/token", {
    form: {
      grant_type: "authorization_code",
      code: callback.searchParams.get("code")!,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${baseURL}/api/mcp`,
    },
  });
  expect(token.ok(), await token.text()).toBe(true);
  const { access_token: accessToken } = await token.json();

  const response = await request.post("/api/mcp", {
    data: listTemplates,
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json, text/event-stream" },
  });
  expect(response.status()).toBe(200);
  const body = await response.text();
  const message = JSON.parse(body.startsWith("{") ? body : body.split("\ndata: ")[1]!.split("\n")[0]!);
  const catalog = JSON.parse(message.result.content[0].text);
  expect(catalog.templates).toContainEqual(expect.objectContaining({ id: "rechnung", title: "Rechnung" }));
});
