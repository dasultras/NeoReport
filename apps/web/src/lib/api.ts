import type { App } from "@neoreport/api";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";

export const appBase = new URL(document.baseURI).pathname;
export const api = hc<App>(appBase);
export const authClient = createAuthClient({ basePath: `${appBase}api/auth` });
export const me = api.api.v1.me.$get().then((response) => (response.ok ? response.json() : null));
