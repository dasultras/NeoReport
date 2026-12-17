import type { App } from "@neoreport/api";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";

export const appBase = new URL(document.baseURI).pathname;
export const authClient = createAuthClient({ basePath: `${appBase}api/auth` });
export const me = hc<App>(appBase)
  .api.v1.me.$get()
  .then((response) => (response.ok ? response.json() : null));

// WHY: an expired OIDC session leads back to sign-in; d.velop sessions show their own banner instead
async function fetchWithSession(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status !== 401) return response;
  const login = response.headers.get("X-NeoReport-Login") ?? (await me)?.sessionSource;
  if (login === "oidc") {
    const signIn = new URL(appBase + "anmelden", location.origin);
    if (location.pathname === appBase + "dms/dvelop") {
      const search = new URLSearchParams(location.search);
      signIn.searchParams.set("dvelopRepo", search.get("repoId") ?? "");
      signIn.searchParams.set("dvelopDoc", search.get("docId") ?? "");
      signIn.searchParams.set("mode", search.get("mode") === "edit" ? "edit" : "create");
    }
    location.assign(signIn);
  }
  return response;
}

export const api = hc<App>(appBase, { fetch: fetchWithSession });
