import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import type { RJSFSchema } from "@rjsf/utils";
import { AppHeader } from "@/components/app-header";
import { api, appBase, me } from "@/lib/api";
import { findDocument, loadDocument } from "@/lib/documents";
import { loadDvelopContext, loadDvelopForm } from "@/lib/dvelop";
import {
  actionKinds,
  channels,
  jobGroups,
  periods,
  type ActionKind,
  type Channel,
  type JobGroup,
  type Period,
} from "@/mock/verwaltung";

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

// WHY: the default search parser turns numeric ids like ?docId=42 into numbers
function id(value: unknown): string | undefined {
  return typeof value === "number" ? String(value) : text(value);
}

function positiveInt(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : undefined;
}

const rootRoute = createRootRoute();

const anmeldenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "anmelden",
  beforeLoad: async () => {
    if (!new URLSearchParams(window.location.search).has("sig") && (await me)) {
      throw redirect({ to: "/", replace: true });
    }
  },
  component: lazyRouteComponent(() => import("@/routes/anmelden"), "AnmeldenPage"),
});

const zugriffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "zugriff",
  loader: async () => {
    const clientId = new URLSearchParams(window.location.search).get("client_id") ?? "";
    const response = await fetch(
      `${appBase}api/auth/oauth2/public-client?${new URLSearchParams({ client_id: clientId })}`,
    );
    const client = response.ok ? ((await response.json()) as { client_name?: string }) : {};
    return { clientId, clientName: client.client_name ?? clientId };
  },
  component: lazyRouteComponent(() => import("@/routes/zugriff"), "ZugriffPage"),
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async () => {
    if (!(await me)) throw redirect({ to: "/anmelden", replace: true });
  },
  component: () => (
    <>
      <AppHeader />
      <Outlet />
    </>
  ),
});

const startRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({ q: text(search.q) }),
  loader: async () => {
    const response = await api.api.v1.templates.$get();
    if (!response.ok) throw new Error("Die Vorlagen konnten nicht geladen werden.");
    return response.json();
  },
  component: lazyRouteComponent(() => import("@/routes/start"), "StartPage"),
});

export type DvelopSearch = { repoId?: string; docId?: string; bindingId?: string; version?: string };

const formularRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "vorlagen/$templateId",
  gcTime: 0,
  validateSearch: (
    search: Record<string, unknown>,
  ): { schritt?: number; dokument?: string; dmsObjectId?: string } & DvelopSearch => ({
    schritt: positiveInt(search.schritt),
    dokument: text(search.dokument),
    dmsObjectId: id(search.dmsObjectId),
    repoId: id(search.repoId),
    docId: id(search.docId),
    bindingId: text(search.bindingId),
    version: id(search.version),
  }),
  loaderDeps: ({ search: { dmsObjectId, dokument, repoId, docId, bindingId, version } }) => ({
    dmsObjectId,
    dokument,
    repoId,
    docId,
    bindingId,
    version,
  }),
  loader: async ({ params: { templateId }, deps: { dmsObjectId, dokument, repoId, docId, bindingId, version } }) => {
    const [schema, example, dms, document] = await Promise.all([
      api.api.v1.templates[":templateId"].schema.$get({ param: { templateId } }),
      fetch(`${appBase}api/v1/repo/templates/${encodeURIComponent(templateId)}/example.json`),
      api.api.v1.dms.status.$get(),
      dokument ? (findDocument(dokument) ?? loadDocument(dokument)) : undefined,
    ]);
    if (schema.status === 404) return undefined;
    if (!schema.ok || !dms.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
    if (dokument && !document) throw redirect({ to: "/fertig/$documentId", params: { documentId: dokument } });
    const dmsStatus = await dms.json();
    const dvelop =
      dmsStatus.adapter === "dvelop" && repoId && docId && bindingId
        ? await loadDvelopForm(repoId, docId, bindingId, version)
        : undefined;
    const prefill =
      dmsObjectId && dmsStatus.enabled && dmsStatus.adapter !== "dvelop"
        ? await api.api.v1.dms.objects[":objectId"].prefill
            .$get({
              param: { objectId: dmsObjectId },
              query: { templateId },
            })
            .catch(() => undefined)
        : undefined;
    return {
      schema: (await schema.json()) as RJSFSchema,
      example: example.ok ? ((await example.json()) as unknown) : undefined,
      documentPayload: document?.templateId === templateId ? document.payload : undefined,
      dms: dmsStatus,
      prefill: prefill?.ok ? await prefill.json() : undefined,
      prefillFailed: Boolean(dmsObjectId && dmsStatus.enabled && !prefill?.ok),
      dvelop,
    };
  },
  component: lazyRouteComponent(() => import("@/routes/formular"), "FormularPage"),
});

const fertigRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "fertig/$documentId",
  gcTime: 0,
  // INVARIANT: only DMS results come from the tab; generated PDFs are re-checked against session and owner on every visit
  loader: ({ params: { documentId } }) => {
    const document = findDocument(documentId);
    return document?.dms ? document : loadDocument(documentId);
  },
  component: lazyRouteComponent(() => import("@/routes/fertig"), "FertigPage"),
});

const dvelopRoute = createRoute({
  // WHY: an expired d.velop session must reach this page instead of the OIDC sign-in
  getParentRoute: () => rootRoute,
  path: "dms/dvelop",
  validateSearch: (search: Record<string, unknown>): { repoId: string; docId: string; mode: "create" | "edit" } => ({
    repoId: id(search.repoId) ?? "",
    docId: id(search.docId) ?? "",
    mode: search.mode === "edit" ? "edit" : "create",
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => loadDvelopContext(deps),
  component: () => (
    <>
      <AppHeader />
      <Outlet />
    </>
  ),
});

const dvelopPageRoute = createRoute({
  getParentRoute: () => dvelopRoute,
  path: "/",
  component: lazyRouteComponent(() => import("@/routes/dvelop"), "DvelopPage"),
});

const importRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "import",
  component: lazyRouteComponent(() => import("@/routes/import"), "ImportPage"),
});

const serienbriefRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "serienbrief",
  loader: async () => {
    const [templates, dms, batches] = await Promise.all([
      api.api.v1.templates.$get(),
      api.api.v1.dms.status.$get(),
      api.api.v1.batches.$get(),
    ]);
    if (!templates.ok || !dms.ok || !batches.ok) throw new Error("Die Serienbriefe konnten nicht geladen werden.");
    return { templates: await templates.json(), dms: await dms.json(), batches: await batches.json() };
  },
  component: lazyRouteComponent(() => import("@/routes/serienbrief"), "SerienbriefPage"),
});

const serienbriefBatchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "serienbrief/$batchId",
  loader: async ({ params: { batchId } }) => {
    const response = await api.api.v1.batches[":batchId"].$get({ param: { batchId } });
    if (response.ok) return response.json();
    if (response.status < 500) return undefined;
    throw new Error("Der Serienbrief konnte nicht geladen werden.");
  },
  component: lazyRouteComponent(() => import("@/routes/serienbrief"), "SerienbriefBatchPage"),
});

const mockRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "mock",
  component: () => (
    <>
      <AppHeader />
      <Outlet />
    </>
  ),
});

const akteRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "akte/$akteId",
  component: lazyRouteComponent(() => import("@/routes/akte"), "AktePage"),
});

const verwaltungRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "verwaltung",
  component: lazyRouteComponent(() => import("@/routes/verwaltung/layout"), "VerwaltungLayout"),
});

const verwaltungIndexRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/mock/verwaltung/vorlagen", replace: true });
  },
});

const verwaltungVorlagenRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "vorlagen",
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({ q: text(search.q) }),
  component: lazyRouteComponent(() => import("@/routes/verwaltung/vorlagen"), "VerwaltungVorlagenPage"),
});

const verwaltungAuftraegeRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "auftraege",
  validateSearch: (search: Record<string, unknown>): { status?: JobGroup; auftrag?: string } => ({
    status: jobGroups.find((group) => group.id === search.status)?.id,
    auftrag: text(search.auftrag),
  }),
  component: lazyRouteComponent(() => import("@/routes/verwaltung/auftraege"), "VerwaltungAuftraegePage"),
});

const verwaltungProtokollRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "protokoll",
  validateSearch: (
    search: Record<string, unknown>,
  ): { zeitraum?: Period; q?: string; aktion?: ActionKind; zugang?: Channel } => ({
    zeitraum: periods.find((period) => period.id === search.zeitraum)?.id,
    q: text(search.q),
    aktion: actionKinds.find((kind) => kind.id === search.aktion)?.id,
    zugang: channels.find((channel) => channel === search.zugang),
  }),
  component: lazyRouteComponent(() => import("@/routes/verwaltung/protokoll"), "VerwaltungProtokollPage"),
});

const verwaltungZugaengeRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "zugaenge",
  component: lazyRouteComponent(() => import("@/routes/verwaltung/zugaenge"), "VerwaltungZugaengePage"),
});

const routeTree = rootRoute.addChildren([
  anmeldenRoute,
  zugriffRoute,
  dvelopRoute.addChildren([dvelopPageRoute]),
  appRoute.addChildren([startRoute, formularRoute, fertigRoute, importRoute, serienbriefRoute, serienbriefBatchRoute]),
  mockRoute.addChildren([
    akteRoute,
    verwaltungRoute.addChildren([
      verwaltungIndexRoute,
      verwaltungVorlagenRoute,
      verwaltungAuftraegeRoute,
      verwaltungProtokollRoute,
      verwaltungZugaengeRoute,
    ]),
  ]),
]);

export const router = createRouter({ routeTree, basepath: appBase, scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
