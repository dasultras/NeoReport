import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { verifyWebhook } from "./webhook";

const secret = "0123456789abcdef";
const body = '{"ref":"refs/heads/main"}';
const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("verifyWebhook", () => {
  test("accepts a GitHub, Gitea or Forgejo signature", () => {
    expect(verifyWebhook(secret, body, new Headers({ "X-Hub-Signature-256": signature }))).toBe(true);
  });

  test("rejects a signature over a different body", () => {
    expect(verifyWebhook(secret, `${body} `, new Headers({ "X-Hub-Signature-256": signature }))).toBe(false);
  });

  test("accepts the GitLab token", () => {
    expect(verifyWebhook(secret, body, new Headers({ "X-Gitlab-Token": secret }))).toBe(true);
  });

  test("rejects a wrong token and a missing header", () => {
    expect(verifyWebhook(secret, body, new Headers({ "X-Gitlab-Token": "wrong" }))).toBe(false);
    expect(verifyWebhook(secret, body, new Headers())).toBe(false);
  });
});
