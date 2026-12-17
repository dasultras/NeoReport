import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { account, oidcSettings, oidcChallenge, organization, session } from "@neoreport/shared/db/schema";
import { parseEnv } from "@neoreport/shared/env";
import { symmetricEncrypt } from "better-auth/crypto";
import { and, eq, gt, isNotNull, sql } from "drizzle-orm";
import { writeAudit } from "./admin-audit";
import { auth } from "./auth";
import { database } from "./db";
import { invalidateOidc, oidcProvider } from "./oidc-provider";
import { membership, requireAdmin, type AppEnv } from "./rbac";

const path = "/api/v1/admin/oidc";
const env = parseEnv(process.env);
const provider = z.object({ issuer: z.string(), clientId: z.string() });
const local = new Set(["127.0.0.1", "localhost", "[::1]"]);
const stage = z.strictObject({
  issuer: z
    .url()
    .max(2048)
    .refine((value) => {
      const url = URL.parse(value);
      if (!url) return false;
      if (url.search || url.hash || url.username || url.password) return false;
      return (
        url.protocol === "https:" ||
        (url.protocol === "http:" && local.has(url.hostname) && local.has(new URL(env.BETTER_AUTH_URL).hostname))
      );
    }),
  clientId: z.string().trim().min(1).max(512),
  clientSecret: z.string().min(1).max(4096).optional(),
});
const change = z.union([stage, z.strictObject({ activate: z.uuid() }), z.strictObject({ cancel: z.uuid() })]);
const state = provider.extend({
  locked: z.boolean(),
  pending: provider.extend({ id: z.uuid(), verified: z.boolean(), linked: z.number() }).optional(),
});

export const adminOidcRoutes = new OpenAPIHono<AppEnv>()
  .openapi(
    createRoute({
      method: "get",
      path,
      middleware: requireAdmin,
      responses: { 200: { description: "Sign-in settings", content: { "application/json": { schema: state } } } },
    }),
    async (c) => {
      const { issuer, clientId, locked } = await oidcProvider(database);
      const pending =
        !locked && (await database.query.oidcSettings.findFirst({ where: eq(oidcSettings.id, "pending") }));
      const links = pending
        ? await database
            .select()
            .from(oidcChallenge)
            .where(
              and(
                eq(oidcChallenge.revision, pending.revision),
                isNotNull(oidcChallenge.identity),
                gt(oidcChallenge.expiresAt, sql`now()`),
              ),
            )
        : [];
      const login = await auth.api.getSession({ headers: c.req.raw.headers });
      c.header("Cache-Control", "private, no-store");
      return c.json(
        {
          issuer,
          clientId,
          locked,
          pending: pending
            ? {
                id: pending.revision,
                issuer: pending.issuer,
                clientId: pending.clientId,
                verified: links.some((row) => row.sessionId === login?.session.id),
                linked: links.length,
              }
            : undefined,
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path,
      middleware: requireAdmin,
      request: { body: { required: true, content: { "application/json": { schema: change } } } },
      responses: {
        204: { description: "Provider setting updated" },
        409: { description: "Locked, stale or unverified provider" },
      },
    }),
    async (c) => {
      if (env.OIDC_LOCKED) return c.body(null, 409);
      const input = c.req.valid("json");
      const login = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!login) return c.body(null, 409);
      const actorId = login.user.id;
      const ok = await database.transaction(async (tx) => {
        await tx
          .select({ id: organization.id })
          .from(organization)
          .where(eq(organization.id, c.get("membership").organization.id))
          .for("update");
        if (
          (await membership(actorId, tx))?.role !== "admin" ||
          !(await tx.query.session.findFirst({
            where: and(eq(session.id, login.session.id), gt(session.expiresAt, sql`now()`)),
          }))
        )
          return false;
        const [pending] = await tx.select().from(oidcSettings).where(eq(oidcSettings.id, "pending")).for("update");
        if ("issuer" in input) {
          if (pending || (input.clientSecret && !env.BETTER_AUTH_SECRET)) return false;
          const { issuer, clientId, clientSecret } = input;
          const discoveryUrl = issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
          const encryptedSecret =
            clientSecret && env.BETTER_AUTH_SECRET
              ? await symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data: clientSecret })
              : null;
          await tx.insert(oidcSettings).values({ id: "pending", issuer, clientId, encryptedSecret, discoveryUrl });
          await writeAudit(tx, {
            actorId,
            action: "oidc.stage",
            channel: "browser",
            objectId: issuer,
            outcome: "succeeded",
          });
          return true;
        }
        if (!pending || pending.revision !== ("cancel" in input ? input.cancel : input.activate)) return false;
        if ("cancel" in input) {
          await tx.delete(oidcChallenge).where(eq(oidcChallenge.revision, pending.revision));
          await tx.delete(oidcSettings).where(eq(oidcSettings.id, "pending"));
        } else {
          const links = await tx
            .select()
            .from(oidcChallenge)
            .where(
              and(
                eq(oidcChallenge.revision, pending.revision),
                isNotNull(oidcChallenge.identity),
                gt(oidcChallenge.expiresAt, sql`now()`),
              ),
            );
          if (!links.some((row) => row.userId === actorId && row.sessionId === login.session.id)) return false;
          await tx.execute(sql`LOCK TABLE ${account} IN SHARE ROW EXCLUSIVE MODE`);
          const existing = await tx
            .select({ identity: account.accountId, userId: account.userId })
            .from(account)
            .where(eq(account.providerId, "oidc"));
          const owners = new Map(existing.map((row) => [row.identity, row.userId]));
          const additions = [];
          for (const { userId, identity } of links) {
            if (!identity) return false;
            const assigned = owners.get(identity);
            if (assigned && assigned !== userId) return false;
            if (!assigned) additions.push({ id: crypto.randomUUID(), userId, providerId: "oidc", accountId: identity });
          }
          if (additions.length) await tx.insert(account).values(additions);
          const active = { ...pending, id: "active" as const };
          await tx.insert(oidcSettings).values(active).onConflictDoUpdate({ target: oidcSettings.id, set: active });
          await invalidateOidc(tx);
        }
        await writeAudit(tx, {
          actorId,
          action: "cancel" in input ? "oidc.cancel" : "oidc.switch",
          channel: "browser",
          objectId: pending.issuer,
          outcome: "succeeded",
        });
        return true;
      });
      return ok ? c.body(null, 204) : c.body(null, 409);
    },
  );
