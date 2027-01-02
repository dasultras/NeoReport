import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import type { RJSFSchema } from "@rjsf/utils";
import type { InferResponseType } from "hono/client";
import { AppShell } from "@/components/app-header";
import {
  DvelopPending,
  ErrorState,
  FertigPending,
  FormularPending,
  NotFound,
  RouteError,
  SerienbriefBatchPending,
  SerienbriefPending,
  StartPending,
  VerwaltungAuftraegePending,
  VerwaltungProtokollPending,
  VerwaltungVorlagenPending,
  VerwaltungZugaengePending,
} from "@/components/route-fallbacks";
import {
  adminBatchStatuses,
  auditActionLabels,
  auditChannelLabels,
  auditPageSize,
  auditPeriods,
  auditSince,
} from "@/lib/admin-filters";
import { adminPages, api, appBase, loadMe, me } from "@/lib/api";
import { findDocument, loadDocument } from "@/lib/documents";
import { draftKey, keepDrafts, readDraft } from "@/lib/drafts";
import { loadDvelopContext, loadDvelopForm } from "@/lib/dvelop";
import { returnUrl } from "@/lib/return-url";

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

const rootRoute = createRootRoute({
  beforeLoad: async () => keepDrafts((await loadMe())?.id),
  notFoundComponent: () => (
    <AppShell>
      <NotFound />
    </AppShell>
  ),
});

const anmeldenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "anmelden",
  beforeLoad: async () => {
    const search = new URLSearchParams(window.location.search);
    if (
      search.has("setup") ||
      window.location.hash.startsWith("#setup=") ||
      search.has("oidc") ||
      search.get("error") === "oidc_link" ||
      window.location.hash.startsWith("#recovery=")
    )
      return;
    if (!search.has("sig") && (await me)?.sessionSource === "oidc") {
      throw redirect({ href: returnUrl(search.get("ziel"), document.baseURI), reloadDocument: true, replace: true });
    }
  },
  component: lazyRouteComponent(() => import("@/routes/anmelden"), "AnmeldenPage"),
});

const verknuepfenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "verknuepfen",
  component: lazyRouteComponent(() => import("@/routes/verknuepfen"), "VerknuepfenPage"),
});

const zugriffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "zugriff",
  loader: async ({ location }) => {
    const clientId = new URLSearchParams(location.searchStr).get("client_id") ?? "";
    if (!clientId) return { clientId };
    const client: unknown = await fetch(
      `${appBase}api/auth/oauth2/public-client?${new URLSearchParams({ client_id: clientId })}`,
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .catch(() => undefined);
    const clientName =
      client && typeof client === "object" && "client_name" in client ? text(client.client_name) : undefined;
    return { clientId, clientName: clientName ?? clientId };
  },
  component: lazyRouteComponent(() => import("@/routes/zugriff"), "ZugriffPage"),
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ location }) => {
    if (await me) return;
    throw redirect({
      to: "/anmelden",
      search: { ziel: location.href === "/" ? undefined : location.publicHref },
      replace: true,
    });
  },
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

async function alfrescoNode(objectId: string) {
  const response = await api.api.v1.dms.alfresco[":objectId"].$get({
    param: { objectId: encodeURIComponent(objectId) },
  });
  if (!response.ok) throw new Error("Das Alfresco-Objekt fehlt oder du hast keinen Zugriff darauf.");
  return response.json();
}

const alfrescoRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "alfresco/$objectId",
  pendingComponent: FormularPending,
  loader: async ({ params: { objectId } }) => {
    const { templateRepoId, templateId, isFolder } = await alfrescoNode(objectId);
    if (isFolder || !templateRepoId || !templateId) throw new Error("Das ist kein NeoReport-Dokument.");
    throw redirect({
      to: "/vorlagen/$templateRepoId/$templateId",
      params: { templateRepoId, templateId },
      search: { dmsObjectId: objectId },
      replace: true,
    });
  },
});

const startRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): { q?: string; alfrescoFolder?: string } => ({
    q: text(search.q),
    alfrescoFolder: text(search.alfrescoFolder),
  }),
  loaderDeps: ({ search }) => ({ alfrescoFolder: search.alfrescoFolder }),
  loader: async ({ deps: { alfrescoFolder } }) => {
    const folder = alfrescoFolder ? await alfrescoNode(alfrescoFolder) : undefined;
    if (folder && !folder.isFolder) throw new Error("Das Ziel ist kein Alfresco-Ordner.");
    const response = await api.api.v1.templates.$get({ query: {} }).catch(() => undefined);
    if (!response?.ok) throw new Error("Die Vorlagen konnten nicht geladen werden.");
    return { templates: await response.json(), folderName: folder?.name };
  },
  pendingComponent: StartPending,
  component: lazyRouteComponent(() => import("@/routes/start"), "StartPage"),
});

export type DvelopSearch = { repoId?: string; docId?: string; bindingId?: string; version?: string };

const formularRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "vorlagen/$templateRepoId/$templateId",
  gcTime: 0,
  // WHY: clicking the current step again reloads the route, which would swap the template under inputs of an older one
  staleTime: Infinity,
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
  loader: async ({ params: { templateRepoId, templateId }, deps }) => {
    const { dmsObjectId, dokument, repoId, docId, bindingId, version } = deps;
    const userId = (await me)!.id;
    const key = draftKey(userId, [templateRepoId, templateId, deps]);
    const saved = readDraft(key);
    const [template, dms, document] = await Promise.all([
      api.api.v1.templates[":templateRepoId"][":templateId"]
        .$get({ param: { templateRepoId, templateId } })
        .catch(() => undefined),
      api.api.v1.dms.status.$get().catch(() => undefined),
      dokument ? (findDocument(dokument) ?? loadDocument(dokument)) : undefined,
    ]);
    if (template?.status === 404) return undefined;
    if (!template?.ok || !dms?.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
    const { path, schema, example } = await template.json();
    // WHY: a draft made with an older template could put a field dropped since into the PDF
    const draft = JSON.stringify(saved?.schema) === JSON.stringify(schema) ? saved : undefined;
    if (dokument && typeof document !== "object" && !draft) {
      throw redirect({ to: "/fertig/$documentId", params: { documentId: dokument } });
    }
    const dmsStatus = await dms.json();
    const dvelop =
      dmsStatus.adapter === "dvelop" && repoId && docId && bindingId
        ? await loadDvelopForm(templateRepoId, repoId, docId, bindingId, version)
        : undefined;
    const prefill =
      dmsObjectId && dmsStatus.enabled && dmsStatus.adapter !== "dvelop"
        ? await api.api.v1.dms.objects[":objectId"].prefill
            .$get({
              param: { objectId: encodeURIComponent(dmsObjectId) },
              query: { templateRepoId, templateId },
            })
            .catch(() => undefined)
        : undefined;
    if (dmsObjectId && dmsStatus.adapter === "alfresco" && !prefill?.ok)
      throw new Error("Das Dokument oder der Ordner konnte nicht aus Alfresco geladen werden.");
    const dmsPrefill = prefill?.ok ? await prefill.json() : undefined;
    const source =
      typeof document === "object" && document.templateRepoId === templateRepoId && document.templateId === templateId
        ? document.payload
        : (dmsPrefill?.payload ?? (dvelop?.kind === "ready" ? dvelop.payload : undefined));
    // WHY: a draft based on older DMS data would silently bring that data back
    const outdated = source && draft && JSON.stringify(draft.source) !== JSON.stringify(source);
    return {
      templatePath: path,
      schema: schema as RJSFSchema,
      example,
      // WHY: inputs of an imported PDF exist only in this tab and the DMS may be down, then the draft still has them
      source: source ?? draft?.source,
      draftKey: key,
      draft: outdated ? undefined : draft,
      dms: dmsStatus,
      prefill: dmsPrefill,
      prefillFailed: Boolean(dmsObjectId && dmsStatus.enabled && !prefill?.ok && !draft),
      dvelop,
    };
  },
  pendingComponent: FormularPending,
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
  pendingComponent: FertigPending,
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
  pendingComponent: () => (
    <AppShell>
      <DvelopPending />
    </AppShell>
  ),
  errorComponent: (props) => (
    <AppShell>
      <RouteError {...props} />
    </AppShell>
  ),
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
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
      api.api.v1.templates.$get({ query: { usage: "batch" } }).catch(() => undefined),
      api.api.v1.dms.status.$get().catch(() => undefined),
      api.api.v1.batches.$get().catch(() => undefined),
    ]);
    if (!templates?.ok || !dms?.ok || !batches?.ok) throw new Error("Die Serienbriefe konnten nicht geladen werden.");
    return { templates: await templates.json(), dms: await dms.json(), batches: await batches.json() };
  },
  pendingComponent: SerienbriefPending,
  component: lazyRouteComponent(() => import("@/routes/serienbrief"), "SerienbriefPage"),
});

let lastBatch:
  | (InferResponseType<(typeof api.api.v1.batches)[":batchId"]["$get"], 200> & { title: string; outdated: boolean })
  | undefined;

const serienbriefBatchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "serienbrief/$batchId",
  loader: async ({ params: { batchId } }) => {
    try {
      const [batch, templates] = await Promise.all([
        api.api.v1.batches[":batchId"].$get({ param: { batchId } }),
        api.api.v1.templates.$get({ query: {} }),
      ]);
      if (!batch.ok && batch.status < 500) return undefined;
      if (!batch.ok || !templates.ok) throw new Error();
      const detail = await batch.json();
      const title = (await templates.json()).find(
        (entry) => entry.templateRepoId === detail.templateRepoId && entry.id === detail.templateId,
      )?.title;
      lastBatch = { ...detail, title: title ?? detail.templateId, outdated: false };
      return lastBatch;
    } catch {
      if (lastBatch?.batchId !== batchId) throw new Error("Der Serienbrief konnte nicht geladen werden.");
      // WHY: a missed poll keeps the last state on screen, and the new object makes the page poll again
      return { ...lastBatch, outdated: true };
    }
  },
  pendingComponent: SerienbriefBatchPending,
  component: lazyRouteComponent(() => import("@/routes/serienbrief"), "SerienbriefBatchPage"),
});

const pruefungRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "pruefung",
  gcTime: 0,
  beforeLoad: async () => {
    if (!(await me)?.canReview) throw redirect({ to: "/", replace: true });
  },
  loader: async ({ abortController }) => {
    const response = await api.api.v1["template-reviews"].$get({}, { init: { signal: abortController.signal } });
    if (!response.ok) throw new Error("Die offenen Prüfungen konnten nicht geladen werden.");
    return response.json();
  },
  component: lazyRouteComponent(() => import("@/routes/pruefung"), "PruefungPage"),
});

const verwaltungRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "verwaltung",
  beforeLoad: async () => {
    if (!adminPages(await me).length) throw redirect({ to: "/", replace: true });
  },
  component: lazyRouteComponent(() => import("@/routes/verwaltung/layout"), "VerwaltungLayout"),
});

const verwaltungIndexRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "/",
  beforeLoad: async () => {
    throw redirect({ to: adminPages(await me)[0] ?? "/", replace: true });
  },
});

const verwaltungVorlagenRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "vorlagen",
  loader: async () => {
    const [response, dms] = await Promise.all([
      api.api.v1.admin.templates.$get().catch(() => undefined),
      api.api.v1.dms.status.$get().catch(() => undefined),
    ]);
    if (!response?.ok || !dms?.ok) throw new Error("Der Vorlagenstand konnte nicht geladen werden.");
    return { repository: await response.json(), dms: await dms.json() };
  },
  pendingComponent: VerwaltungVorlagenPending,
  component: lazyRouteComponent(() => import("@/routes/verwaltung/vorlagen"), "VerwaltungVorlagenPage"),
  errorComponent: ErrorState,
});

const verwaltungAuftraegeListRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  id: "auftraege-list",
  loader: async () => {
    const [list, templates] = await Promise.all([
      api.api.v1.admin.batches.$get().catch(() => undefined),
      api.api.v1.templates
        .$get({ query: {} })
        .then(async (response) => (response.ok ? response.json() : []))
        .catch(() => []),
    ]);
    if (!list?.ok) throw new Error("Die Aufträge konnten nicht geladen werden.");
    const titles = new Map(
      templates.map((entry) => [`${entry.templateRepoId}/${entry.id}`, `${entry.title} · ${entry.repositoryName}`]),
    );
    return (await list.json()).map((batch) => ({
      ...batch,
      title: titles.get(`${batch.templateRepoId}/${batch.templateId}`) ?? batch.templateId,
    }));
  },
  pendingComponent: VerwaltungAuftraegePending,
  errorComponent: ErrorState,
});

const verwaltungAuftraegeRoute = createRoute({
  getParentRoute: () => verwaltungAuftraegeListRoute,
  path: "auftraege",
  validateSearch: (
    search: Record<string, unknown>,
  ): { status?: (typeof adminBatchStatuses)[number]; auftrag?: string } => ({
    status: adminBatchStatuses.find((status) => status === search.status),
    auftrag: text(search.auftrag),
  }),
  loaderDeps: ({ search: { auftrag } }) => ({ auftrag }),
  loader: ({ deps: { auftrag } }) => ({
    // WHY: the sheet needs to own the detail's loading and error states
    detail: auftrag
      ? api.api.v1.admin.batches[":batchId"]
          .$get({ param: { batchId: auftrag } })
          .then(async (response) => (response.ok ? { batch: await response.json() } : { status: response.status }))
          .catch(() => ({ status: undefined }))
      : undefined,
  }),
  component: lazyRouteComponent(() => import("@/routes/verwaltung/auftraege"), "VerwaltungAuftraegePage"),
});

const verwaltungProtokollRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "protokoll",
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    zeitraum?: (typeof auditPeriods)[number]["id"];
    q?: string;
    aktion?: keyof typeof auditActionLabels;
    zugang?: keyof typeof auditChannelLabels;
    seite?: number;
  } => ({
    zeitraum: auditPeriods.find((period) => period.id === search.zeitraum)?.id,
    q: id(search.q)?.slice(0, 200),
    aktion: (Object.keys(auditActionLabels) as (keyof typeof auditActionLabels)[]).find((key) => key === search.aktion),
    zugang: (Object.keys(auditChannelLabels) as (keyof typeof auditChannelLabels)[]).find(
      (key) => key === search.zugang,
    ),
    seite: positiveInt(search.seite),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ abortController, deps }) => {
    const seite = deps.seite ?? 1;
    const filters = { since: auditSince(deps.zeitraum), q: deps.q, action: deps.aktion, channel: deps.zugang };
    return {
      filters,
      audit: api.api.v1.admin.audit
        .$get(
          { query: { ...filters, offset: (seite - 1) * auditPageSize, limit: auditPageSize } },
          { init: { signal: abortController.signal } },
        )
        .then(async (response) => (response.ok ? { ...(await response.json()), seite } : undefined))
        .catch(() => undefined),
    };
  },
  pendingComponent: VerwaltungProtokollPending,
  component: lazyRouteComponent(() => import("@/routes/verwaltung/protokoll"), "VerwaltungProtokollPage"),
  errorComponent: ErrorState,
});

const verwaltungGruppenRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "gruppen",
  loader: async ({ abortController }) => {
    const response = await api.api.v1.admin.groups.$get({}, { init: { signal: abortController.signal } });
    if (!response.ok) throw new Error("Die Gruppen konnten nicht geladen werden.");
    const directory = await response.json();
    if ((await me)?.role !== "admin") return { ...directory, roleState: undefined };
    const roles = await api.api.v1.admin.roles.$get({}, { init: { signal: abortController.signal } });
    if (!roles.ok) throw new Error("Die Rollen konnten nicht geladen werden.");
    return { ...directory, roleState: await roles.json() };
  },
  component: lazyRouteComponent(() => import("@/routes/verwaltung/gruppen"), "VerwaltungGruppenPage"),
  errorComponent: ErrorState,
});

const verwaltungZugaengeRoute = createRoute({
  getParentRoute: () => verwaltungRoute,
  path: "zugaenge",
  loader: ({ abortController }) =>
    Promise.all([
      api.api.v1.admin["api-keys"].$get({}, { init: { signal: abortController.signal } }),
      api.api.v1.admin["mcp-access"].$get({}, { init: { signal: abortController.signal } }),
    ])
      .then(async ([keys, grants]) => {
        if (!keys.ok || !grants.ok) throw new Error();
        const oidc =
          (await me)?.role === "admin"
            ? await api.api.v1.admin.oidc.$get({}, { init: { signal: abortController.signal } })
            : undefined;
        if (oidc && !oidc.ok) throw new Error();
        return { keys: await keys.json(), grants: await grants.json(), oidc: await oidc?.json() };
      })
      .catch(() => {
        throw new Error("Die Zugänge konnten nicht geladen werden.");
      }),
  pendingComponent: VerwaltungZugaengePending,
  component: lazyRouteComponent(() => import("@/routes/verwaltung/zugaenge"), "VerwaltungZugaengePage"),
  errorComponent: ErrorState,
});

const routeTree = rootRoute.addChildren([
  anmeldenRoute,
  verknuepfenRoute,
  zugriffRoute,
  dvelopRoute.addChildren([dvelopPageRoute]),
  appRoute.addChildren([
    startRoute,
    alfrescoRoute,
    formularRoute,
    fertigRoute,
    importRoute,
    serienbriefRoute,
    serienbriefBatchRoute,
    pruefungRoute,
    verwaltungRoute.addChildren([
      verwaltungIndexRoute,
      verwaltungVorlagenRoute,
      verwaltungGruppenRoute,
      verwaltungAuftraegeListRoute.addChildren([verwaltungAuftraegeRoute]),
      verwaltungProtokollRoute,
      verwaltungZugaengeRoute,
    ]),
  ]),
]);

export const router = createRouter({
  routeTree,
  basepath: appBase,
  scrollRestoration: true,
  defaultErrorComponent: RouteError,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
