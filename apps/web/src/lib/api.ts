import type { App } from "@neoreport/api";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";

export const appBase = new URL(document.baseURI).pathname;
export const authClient = createAuthClient({ basePath: `${appBase}api/auth` });
export let me = fetchMe();

async function fetchMe() {
  const response = await hc<App>(appBase).api.v1.me.$get();
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Deine Anmeldung konnte nicht geprüft werden.");
  return response.json();
}

// WHY: a failed request must not answer every later "Erneut versuchen"
export function loadMe() {
  return me.catch(() => (me = fetchMe()));
}

// WHY: an expired OIDC session leads back to sign-in; d.velop sessions show their own banner instead
async function fetchWithSession(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status !== 401) return response;
  const login = response.headers.get("X-NeoReport-Login") ?? (await me)?.sessionSource;
  if (login === "oidc") {
    const signIn = new URL("anmelden", document.baseURI);
    const { pathname, search } = location;
    // WHY: the d.velop entry route checks both sessions again and links accounts; only the router quotes numeric ids
    const entry = appBase + "api/v1/dms/dvelop/client" + search.replaceAll("%22", "");
    signIn.searchParams.set("ziel", pathname === appBase + "dms/dvelop" ? entry : pathname + search);
    location.assign(signIn);
  }
  return response;
}

export const api = hc<App>(appBase, { fetch: fetchWithSession });

export function adminPages(user: Awaited<typeof me>) {
  const can = user?.permissions ?? [];
  return [
    ...(can.includes("repositories") ? ["/verwaltung/vorlagen" as const] : []),
    ...(can.includes("groups") || can.includes("repositories") ? ["/verwaltung/gruppen" as const] : []),
    ...(can.includes("batches") ? ["/verwaltung/auftraege" as const] : []),
    ...(can.includes("audit") ? ["/verwaltung/protokoll" as const] : []),
    ...(can.includes("credentials") ? ["/verwaltung/zugaenge" as const] : []),
  ];
}
