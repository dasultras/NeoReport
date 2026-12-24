import { Popover } from "@base-ui/react/popover";
import { Switch } from "@base-ui/react/switch";
import { PDFViewer, ToolbarItem, type Viewer, type ViewerConfig } from "@embedpdf/viewer-react";
import { deepEquals, type SchemaUtilsType } from "@rjsf/utils";
import { cn } from "cn";
import { Info, Settings } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ActiveField } from "@/components/rjsf";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { dropCompiler, previewMarks, renderPreview, type PreviewMark } from "@/lib/preview";
import { withRequiredExamples } from "@/lib/preview-payload";

const colors = {
  accent: "var(--ring)",
  background: "var(--background)",
  surface: "var(--card)",
  "surface-raised": "var(--popover)",
  text: "var(--foreground)",
  "text-muted": "var(--muted-foreground)",
  border: "var(--border)",
  hover: "var(--accent)",
  canvas: "var(--secondary)",
};

const settingsLabel = "Vorschau-Einstellungen";
const highlightKey = "neoreport-highlight-all-fields";
const panelLayout = { side: "start", width: 236, present: { medium: "dock" } } as const;

const config: ViewerConfig = {
  readOnly: true,
  locale: "de",
  features: { documents: false },
  plugins: { stage: { zoom: { mode: "fit-width" }, padding: 12 } },
  icons: {
    contents: ["M3 5h1 M3 12h1 M3 19h1 M9 5h12 M9 12h12 M9 19h12"],
    pages: ["M4 3h6v7H4z M14 3h6v7h-6z M4 14h6v7H4z M14 14h6v7h-6z"],
  },
  layout: {
    bars: {
      main: {
        place: "top",
        start: [
          ["panel:outline", "panel:thumbnails"],
          ["page:previous", { custom: "page-number" }, "page:next"],
        ],
        end: [
          [{ custom: "zoom", command: "menu:zoom", variants: ["inline", "button"] }, "zoom:fit-width"],
          [{ custom: "settings" }],
        ],
      },
    },
    menus: {
      zoom: [
        ["zoom:fit-page", "zoom:fit-width"],
        ["zoom:100", "zoom:150", "zoom:200"],
      ],
    },
    panels: {
      outline: { ...panelLayout, title: "Inhaltsverzeichnis", icon: "contents" },
      thumbnails: { ...panelLayout, title: "Seiten", icon: "pages" },
    },
    tabs: "never",
  },
};

export function Preview({
  templateId,
  templateRepoId,
  templatePath,
  title,
  schemaUtils,
  example,
  formData,
  activeField,
  onSelect,
  className,
}: {
  templateId: string;
  templateRepoId: string;
  templatePath: string;
  title: string;
  schemaUtils: SchemaUtilsType;
  example: unknown;
  formData: Record<string, unknown>;
  activeField: ActiveField | undefined;
  onSelect: (path: string) => void;
  className?: string;
}) {
  const [mode, setMode] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(document.documentElement.dataset.theme));
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  // WHY: a compiler keeps its files, so a template published since then would only show up after a reload
  useEffect(() => dropCompiler, []);
  const theme = useMemo<ViewerConfig["theme"]>(
    () => ({
      preference: mode === "dark" || mode === "light" ? mode : "system",
      light: colors,
      dark: colors,
    }),
    [mode],
  );
  const [viewer, setViewer] = useState<Viewer>();
  const [marks, setMarks] = useState<PreviewMark[]>();
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(() => {
    try {
      return localStorage.getItem(highlightKey) !== "false";
    } catch {
      return true;
    }
  });
  const [hasExamples, setHasExamples] = useState(false);
  const lastFormData = useRef(formData);
  const optionalField = activeField?.required ? undefined : activeField?.path;

  function changeHighlights(checked: boolean) {
    setShowAll(checked);
    try {
      localStorage.setItem(highlightKey, String(checked));
    } catch {
      // WHY: storage can be blocked; the choice then lasts for this preview
    }
  }

  useEffect(() => {
    if (!viewer) return;
    const controller = new AbortController();
    const { signal } = controller;
    const delay = lastFormData.current === formData ? 0 : 150;
    lastFormData.current = formData;
    const timer = setTimeout(async () => {
      const docs = viewer.documents;
      let pending: string | undefined;
      try {
        const payload = withRequiredExamples(
          schemaUtils,
          schemaUtils.getRootSchema(),
          formData,
          example,
          optionalField?.split("."),
        );
        const bytes = await renderPreview(templateRepoId, templateId, templatePath, payload);
        if (signal.aborted) return;
        const old = docs.getActiveId();
        const { document } = await docs.open({ kind: "bytes", bytes }, { name: title, activate: !old });
        pending = document.id;
        if (signal.aborted) return;
        const target = viewer.forDocument(document.id);
        const nextMarks = await previewMarks(target, payload, schemaUtils, signal).catch((error) => {
          if (!signal.aborted) console.warn("Preview field positions unavailable", error);
          return [];
        });
        if (signal.aborted) return;
        if (old) {
          await target.get("outline").ensureLoaded();
          if (signal.aborted) return;
          const panel = ["panel:outline", "panel:thumbnails"].find((id) => viewer.commands.resolveCommand(id)?.active);
          const current = viewer.get("stage");
          const next = target.get("stage");
          const view = current.getViewState();
          const stop = next.onViewportChanged(() => {
            if (!next.getViewportSize().width) return;
            stop();
            // WHY: EmbedPDF places the first page after notifying viewport listeners.
            queueMicrotask(() => next.applyViewState(view));
          });
          docs.setActive(document.id);
          docs.close(old);
          if (panel && !viewer.commands.resolveCommand(panel)?.active) void viewer.commands.execute(panel);
        }
        pending = undefined;
        setMarks(nextMarks);
        setHasExamples(!deepEquals(payload, formData));
        setFailed(false);
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        setFailed(true);
      } finally {
        if (pending) docs.close(pending);
      }
    }, delay);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [viewer, templateRepoId, templateId, templatePath, title, schemaUtils, example, formData, optionalField]);

  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!viewer) return;
    const camera = viewer.watch(() => viewer.get("stage").getCamera(), redraw);
    const size = viewer.watch(() => viewer.get("stage").getViewportSize(), redraw);
    return () => {
      camera();
      size();
    };
  }, [viewer]);

  const stage = viewer?.tryGet("stage");
  const viewport = stage?.getViewportSize();
  const revealed = useRef<string | undefined>(undefined);
  useEffect(() => {
    const path = activeField?.path;
    if (!path) revealed.current = undefined;
    if (!stage || !viewport?.width || !path || revealed.current === path) return;
    const locations = marks?.filter((mark) => mark.path === path);
    if (!locations?.length) return;
    revealed.current = path;
    if (
      locations.some(({ pageIndex, bounds }) => {
        const box = stage.pageRectToViewport(pageIndex, bounds);
        return (
          box &&
          box.y >= 0 &&
          box.y + box.height <= viewport.height &&
          box.x >= 0 &&
          box.x + box.width <= viewport.width
        );
      })
    )
      return;
    const first = locations[0]!;
    stage.reveal(first.pageIndex, { rect: first.bounds, zoom: "keep", align: { x: 0.35, y: 0.4 } });
  }, [stage, viewport, activeField, marks]);

  return (
    <section aria-label="Vorschau" className={cn("flex min-w-0 flex-col gap-3 lg:sticky lg:top-22", className)}>
      {failed && (
        <p role="alert" className="text-sm text-warning">
          Die Vorschau konnte nicht aktualisiert werden.
        </p>
      )}
      <div
        role="region"
        aria-label="Vorschauseite"
        className="relative isolate h-[calc(100svh-7rem)] min-h-80 overflow-hidden rounded-lg bg-secondary ring-1 ring-foreground/10"
      >
        <PDFViewer {...config} theme={theme} onReady={setViewer} style={{ height: "100%" }}>
          <ToolbarItem id="settings">
            <Popover.Root>
              <Popover.Trigger
                render={<Button variant="ghost" size="icon" />}
                aria-label={settingsLabel}
                title={settingsLabel}
              >
                <Settings className="size-4.5" />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner align="end" sideOffset={8} className="z-50">
                  <Popover.Popup
                    aria-label={settingsLabel}
                    className="rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none"
                  >
                    <label className="flex cursor-pointer items-center justify-between gap-6 px-4 py-3 text-sm font-medium">
                      Alle Felder markieren
                      <Switch.Root
                        checked={showAll}
                        onCheckedChange={changeHighlights}
                        className="flex h-5 w-9 shrink-0 items-center rounded-full bg-input p-0.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring data-checked:bg-primary"
                      >
                        <Switch.Thumb className="size-4 rounded-full bg-primary-foreground motion-safe:transition-transform data-checked:translate-x-4" />
                      </Switch.Root>
                    </label>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </ToolbarItem>
        </PDFViewer>
        {!marks && !failed && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"
          >
            <Spinner /> Vorschau wird geladen…
          </div>
        )}
        {stage && viewport && !failed && (
          <div className="pointer-events-none absolute right-0 bottom-0 overflow-clip" style={viewport}>
            {hasExamples ? (
              <p className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 border-b bg-card px-4 py-2 text-sm">
                <Info aria-hidden="true" className="size-4 shrink-0" />
                Fehlende Angaben sind mit Beispielwerten gefüllt.
              </p>
            ) : null}
            {marks?.map(({ path, label, pageIndex, bounds }) => {
              const box = stage.pageRectToViewport(pageIndex, bounds);
              if (!box) return null;
              const active = activeField?.path === path;
              return (
                <button
                  type="button"
                  key={[path, pageIndex, bounds.x, bounds.y].join(":")}
                  title={label}
                  aria-current={active || undefined}
                  className={cn(
                    "pointer-events-auto absolute cursor-pointer rounded-sm bg-primary/5 ring-1 ring-primary/25 hover:bg-primary/15 hover:ring-primary focus-visible:outline-2 focus-visible:outline-primary aria-current:z-10 aria-current:bg-primary/20 aria-current:ring-2 aria-current:ring-primary",
                    !showAll && !active && "opacity-0 hover:opacity-100 focus-visible:opacity-100",
                  )}
                  style={{ left: box.x - 4, top: box.y - 2, width: box.width + 8, height: box.height + 4 }}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible"))
                      stage.reveal(pageIndex, { rect: bounds, zoom: "keep" });
                  }}
                  onClick={() => onSelect(path)}
                >
                  <span className="sr-only">{label} bearbeiten</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
