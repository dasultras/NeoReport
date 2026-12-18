import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { webhookSecret } from "./playwright.config";

const body = JSON.stringify({ ref: "refs/heads/main" });

test("a signed push webhook reloads the templates", async ({ request }) => {
  const forged = await request.post("/api/webhooks/git/demo", {
    data: body,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": "sha256=00" },
  });
  expect(forged.status()).toBe(401);

  const signature = `sha256=${createHmac("sha256", webhookSecret).update(body).digest("hex")}`;
  const signed = await request.post("/api/webhooks/git/demo", {
    data: body,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature },
  });
  expect(signed.status()).toBe(200);
  expect(await signed.json()).toEqual({ commitSha: expect.stringMatching(/^[0-9a-f]{40}$/) });
});
