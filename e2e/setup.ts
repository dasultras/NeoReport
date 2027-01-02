import * as dbSchema from "../packages/shared/src/db/schema";
import { chromium, expect, request, type FullConfig } from "@playwright/test";
import { fakeSessions } from "../packages/adapter-dvelop/src/fake-dvelop";
import { createDatabase } from "../packages/shared/src/db";
import { parseEnv } from "../packages/shared/src/env";
import { dvelopAppPath, fakeDvelopUrl, webhookSecret } from "./playwright.config";

export default async function setup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL;
  const browser = await chromium.launch();
  const db = createDatabase(parseEnv(process.env).DATABASE_URL);
  const group = { key: "e2e", name: "E2E" };
  try {
    const page = await browser.newPage({ baseURL });
    await page.goto("/");
    await page.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(page.getByRole("banner").getByText("Alice Example")).toBeVisible();
    await db.insert(dbSchema.localGroup).values(group).onConflictDoNothing();
    const alice = await db.query.user.findFirst({ where: (user, { eq }) => eq(user.email, "alice@neoreport.local") });
    const local = await db.query.localGroup.findFirst({ where: (item, { eq }) => eq(item.key, group.key) });
    await db.insert(dbSchema.groupMember).values({ userId: alice!.id, groupId: local!.id }).onConflictDoNothing();
    await expect(
      await page.request.post("/api/webhooks/git/demo", { headers: { "X-Gitlab-Token": webhookSecret } }),
    ).toBeOK();
  } finally {
    await db.$client.end();
  }
  if (process.env.E2E_DVELOP === "0") {
    await browser.close();
    return;
  }

  const client = await request.newContext({ baseURL: fakeDvelopUrl + dvelopAppPath + "/api/v1/" });
  try {
    await Promise.all(
      [fakeSessions.writer, fakeSessions.admin, fakeSessions.reader].map(async (token) => {
        await expect(
          await client.get("me", { headers: { Cookie: "AuthSessionId=" + encodeURIComponent(token) } }),
        ).toBeOK();
      }),
    );
    const admin = await browser.newPage();
    await admin.goto(fakeDvelopUrl + dvelopAppPath + "/");
    await admin.getByRole("button", { name: "Mit Single Sign-on anmelden" }).click();
    await expect(admin.getByRole("banner").getByText("Alice Example")).toBeVisible();
    await admin.context().addCookies([{ name: "AuthSessionId", value: fakeSessions.admin, url: fakeDvelopUrl }]);
    const cookies = await admin.context().cookies(fakeDvelopUrl + dvelopAppPath + "/");
    process.env.E2E_ADMIN_COOKIES = JSON.stringify(cookies);
    const headers = { Cookie: cookies.map(({ name, value }) => name + "=" + value).join("; ") };
    const created = await client.post("admin/groups", { headers, data: group });
    await expect(created).toBeOK();
    const { id } = await created.json();
    const { users } = await (await client.get("admin/groups", { headers })).json();
    await Promise.all(
      users.map(async (user: { id: string }) => {
        await expect(await client.post("admin/groups/" + id, { headers, data: { addUser: user.id } })).toBeOK();
      }),
    );
    await expect(await client.post("admin/templates/demo/sync", { headers })).toBeOK();
  } finally {
    await client.dispose();
    await browser.close();
  }
}
