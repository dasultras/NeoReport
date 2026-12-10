import type { App } from "@neoreport/api";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";

export const api = hc<App>("/");
export const authClient = createAuthClient();
export const me = api.api.v1.me.$get().then((response) => (response.ok ? response.json() : null));
