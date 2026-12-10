import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { AppHeader } from "@/components/app-header";
import { categories, type CategoryId } from "@/mock/data";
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

function positiveInt(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : undefined;
}

function category(value: unknown): CategoryId | undefined {
  return categories.find((entry) => entry.id === value)?.id;
}

const rootRoute = createRootRoute();

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: lazyRouteComponent(() => import("@/app"), "App"),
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

const startRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): { q?: string; kategorie?: CategoryId } => ({
    q: text(search.q),
    kategorie: category(search.kategorie),
  }),
  component: lazyRouteComponent(() => import("@/routes/start"), "StartPage"),
});

const akteRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "akte/$akteId",
  component: lazyRouteComponent(() => import("@/routes/akte"), "AktePage"),
});

const formularRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "vorlagen/$templateId",
  validateSearch: (
    search: Record<string, unknown>,
  ): { schritt?: number; akte?: string; dokument?: string; import?: string } => ({
    schritt: positiveInt(search.schritt),
    akte: text(search.akte),
    dokument: text(search.dokument),
    import: text(search.import),
  }),
  component: lazyRouteComponent(() => import("@/routes/formular"), "FormularPage"),
});

const fertigRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "fertig/$documentId",
  component: lazyRouteComponent(() => import("@/routes/fertig"), "FertigPage"),
});

const importRoute = createRoute({
  getParentRoute: () => mockRoute,
  path: "import",
  validateSearch: (search: Record<string, unknown>): { datei?: string } => ({ datei: text(search.datei) }),
  component: lazyRouteComponent(() => import("@/routes/import"), "ImportPage"),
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
  indexRoute,
  mockRoute.addChildren([
    startRoute,
    akteRoute,
    formularRoute,
    fertigRoute,
    importRoute,
    verwaltungRoute.addChildren([
      verwaltungIndexRoute,
      verwaltungVorlagenRoute,
      verwaltungAuftraegeRoute,
      verwaltungProtokollRoute,
      verwaltungZugaengeRoute,
    ]),
  ]),
]);

export const router = createRouter({ routeTree, scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
