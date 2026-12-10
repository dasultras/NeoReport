import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhook(secret: string, body: string, headers: Headers): boolean {
  const signature = headers.get("x-hub-signature-256");
  if (signature) return safeEqual(signature, `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const token = headers.get("x-gitlab-token");
  return token !== null && safeEqual(token, secret);
}

function safeEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
