import { defaultFormStateBehavior, isRecord } from "@neoreport/shared/migrate";
import Form from "@rjsf/core";
import {
  createSchemaUtils,
  toErrorSchema,
  type RJSFSchema,
  type RJSFValidationError,
  type SchemaUtilsType,
} from "@rjsf/utils";
import { Link, useLoaderData, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Eye,
  FileInput,
  FileText,
  FolderInput,
  Info,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { use, useEffect, useMemo, useRef, useState } from "react";
import {
  type ActiveField,
  fieldId,
  fieldPath,
  templates,
  transformErrors,
  validator,
  widgets,
} from "@/components/rjsf";
import { focusLine, ListField } from "@/components/text-list";
import { alertAction, DvelopBanner } from "@/components/dvelop-banner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { focusHeading, page } from "@/components/route-fallbacks";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Preview } from "@/components/preview";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, me } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import { saveDocument } from "@/lib/documents";
import { type Draft, removeDraft, writeDraft } from "@/lib/drafts";
import { clientUrl, type DvelopForm, objectParam, repos } from "@/lib/dvelop";
import { actionErrors, errorToast } from "@/lib/error-texts";

type FormData = Record<string, unknown>;

const fields = { ArrayField: ListField };
const uiSchema = { "ui:submitButtonOptions": { norender: true } };

function stepOf(error: RJSFValidationError): string {
  return fieldPath(error).split(".")[0]!;
}

function missingText(count: number): string {
  return `${count} ${count === 1 ? "Angabe fehlt" : "Angaben fehlen"}`;
}

function withOptions(schema: RJSFSchema, options: Record<string, string[]>): RJSFSchema {
  const copy = structuredClone(schema);
  for (const [path, values] of Object.entries(options)) {
    const property = path.split(".").reduce<RJSFSchema | undefined>((node, key) => {
      const child = node?.properties?.[key];
      return isRecord(child) ? child : undefined;
    }, copy);
    if (property?.type === "string" && !property.enum && !property.oneOf) property.enum = values;
  }
  return copy;
}

function hasValue(value: unknown): boolean {
  if (value === null || typeof value !== "object") return value !== undefined && value !== null && value !== "";
  return Object.values(value).some(hasValue);
}

function internalFields(
  schemaUtils: SchemaUtilsType,
  schema: RJSFSchema,
  value: unknown,
  name = "",
): { title: string; empty: boolean }[] {
  const node = schemaUtils.retrieveSchema(schema, value);
  if (node["x-internal"] === true) return [{ title: node.title ?? name, empty: !hasValue(value) }];
  if (Array.isArray(value)) {
    const { items } = node;
    return isRecord(items) ? value.flatMap((item) => internalFields(schemaUtils, items, item, name)) : [];
  }
  return Object.entries(node.properties ?? {}).flatMap(([key, property]) =>
    isRecord(property) ? internalFields(schemaUtils, property, isRecord(value) ? value[key] : undefined, key) : [],
  );
}

function titles(internal: { title: string }[]): string {
  return [...new Set(internal.map(({ title }) => title))].join(", ");
}

function sameInputs(a: FormData, b: FormData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function focusField(id: string): boolean {
  const target = document.getElementById(id) ?? document.getElementById(`${id}-0`);
  if (!target && /_\d+$/.test(id)) {
    const list = document.getElementById(id.slice(0, id.lastIndexOf("_")));
    if (list instanceof HTMLTextAreaElement && list.hasAttribute("data-lines")) {
      const row = Number(id.slice(id.lastIndexOf("_") + 1));
      focusLine(list, row);
      return document.activeElement === list;
    }
  }
  const control = target?.matches("input, select, textarea, button")
    ? target
    : target?.querySelector<HTMLElement>("input, select, textarea, button");
  control?.focus();
  return Boolean(control) && document.activeElement === control;
}

function TemplateForm({
  templateId,
  templateRepoId,
  templatePath,
  schema,
  example,
  source,
  draftKey,
  draft,
  onDiscard,
  discarded,
  dms,
  prefill,
  prefillFailed,
  dvelop,
}: {
  templateId: string;
  templateRepoId: string;
  templatePath: string;
  schema: RJSFSchema;
  example: unknown;
  source?: FormData;
  draftKey: string;
  draft?: Draft;
  onDiscard: () => void;
  discarded: boolean;
  dms: { adapter?: string };
  prefill?: {
    context: { objectId: string; versionId?: string; isFolder?: boolean; name?: string; canWrite?: boolean };
    payload: FormData;
  };
  prefillFailed?: boolean;
  dvelop?: DvelopForm;
}) {
  const search = useSearch({ from: "/app/vorlagen/$templateRepoId/$templateId" });
  const navigate = useNavigate({ from: "/vorlagen/$templateRepoId/$templateId" });
  const schemaUtils = useMemo(() => createSchemaUtils(validator, schema, defaultFormStateBehavior), [schema]);
  const steps = useMemo(
    () =>
      Object.entries(schema.properties ?? {}).map(([key, property]) => ({
        key,
        label: typeof property === "object" && property.title ? property.title : key,
      })),
    [schema],
  );
  const title = schema.title ?? templateId;
  const dvelopForm = dvelop?.kind === "ready" ? dvelop : undefined;
  const formSchema = useMemo(
    () => (dvelopForm ? withOptions(schema, dvelopForm.options) : schema),
    [schema, dvelopForm],
  );
  const withDefaults = (payload: FormData = {}): FormData => {
    const defaults = schemaUtils.getDefaultFormState(schema, payload);
    return defaults && !Array.isArray(defaults) ? defaults : {};
  };
  // WHY: a later reload of the route may bring newer DMS data, which these inputs do not contain
  const [draftSource] = useState(source);
  const [initialFormData] = useState(() => withDefaults(source));
  const [formData, setFormData] = useState(() => (draft ? withDefaults(draft.formData) : initialFormData));
  const [restored] = useState(
    () => draft !== undefined && (Boolean(draft.alterationText) || !sameInputs(formData, initialFormData)),
  );
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [storing, setStoring] = useState(false);
  const [activeField, setActiveField] = useState<ActiveField>();
  const pendingFocus = useRef<string | undefined>(undefined);
  const stepList = useRef<HTMLOListElement>(null);
  // WHY: a retry under the same render id lets the DMS uniqueTag prevent a duplicate
  const retryRenderId = useRef(draft?.renderId);
  const [serverErrors, setServerErrors] = useState<RJSFValidationError[]>([]);
  const [view, setView] = useState<"eingaben" | "vorschau">("eingaben");
  const [alterationText, setAlterationText] = useState(draft?.alterationText ?? "");
  const [dvelopState, setDvelopState] = useState<"expired" | "conflict" | { renderId: string }>();
  const { adapter } = dms;
  const canStore = use(me)?.role !== "reader";
  const isVersion = Boolean(search.version);
  const dvelopMode = isVersion ? "edit" : "create";
  const storesInDvelop = Boolean(dvelopForm && canStore && !dvelopState);
  const [alfresco] = useState(() => (adapter === "alfresco" ? prefill?.context : undefined));
  const [writeIssue, setWriteIssue] = useState<string>();
  const storesInDms = canStore && (adapter === "paperless" || (alfresco?.canWrite && !writeIssue));
  const [missingInternal] = useState(() =>
    search.dokument || isVersion || alfresco?.isFolder === false
      ? internalFields(schemaUtils, schema, formData).filter(({ empty }) => empty)
      : [],
  );
  useDocumentTitle(title);

  useEffect(() => {
    const renderId = retryRenderId.current;
    // WHY: an imported PDF exists only in this tab, even its untouched inputs must survive a reload
    if (search.dokument || alterationText || renderId || !sameInputs(formData, initialFormData)) {
      writeDraft(draftKey, { schema, source: draftSource, formData, alterationText, renderId });
    } else removeDraft(draftKey);
  }, [draftKey, schema, draftSource, formData, initialFormData, alterationText, search.dokument]);

  useEffect(() => {
    if (!prefillFailed) return;
    toast.add({
      type: "error",
      title: "Die Angaben aus dem DMS konnten nicht geladen werden.",
      description: "Du kannst das Formular trotzdem leer ausfüllen.",
    });
  }, [prefillFailed]);

  useEffect(() => {
    // WHY: the target step renders only after the navigation commits, a few renders later
    if (pendingFocus.current && focusField(pendingFocus.current)) pendingFocus.current = undefined;
  });

  const stepIndex = Math.min((search.schritt ?? 1) - 1, steps.length - 1);
  const current = steps[stepIndex];
  if (!current) throw new Error(`Template ${templateId} has no steps`);
  const next = steps[stepIndex + 1];

  const { errors } = validator.validateFormData(formData, formSchema, undefined, (raw) =>
    transformErrors(raw, formSchema),
  );
  const shown = [
    ...errors.filter(
      (error) =>
        revealAll ||
        visited.has(stepOf(error)) ||
        touched.has(fieldId(fieldPath(error))) ||
        touched.has(fieldId(fieldPath(error).replace(/\.\d+$/, ""))),
    ),
    ...serverErrors,
  ];
  const missingIn = (key: string) => errors.filter((error) => stepOf(error) === key).length;
  const complete = errors.length === 0;

  useEffect(() => {
    const list = stepList.current;
    const item = list?.children[stepIndex]?.getBoundingClientRect();
    if (!list || !item) return;
    const bounds = list.getBoundingClientRect();
    list.scrollLeft += item.left + item.width / 2 - (bounds.left + bounds.width / 2);
  }, [stepIndex]);

  const goToStep = (index: number) => {
    if (!steps[index]) return;
    setActiveField(undefined);
    setVisited((previous) => new Set(previous).add(current.key));
    // WHY: the footer button that triggered the change may unmount, focus would fall back to body
    stepList.current?.querySelectorAll("button")[index]?.focus();
    void navigate({ search: (previous) => ({ ...previous, schritt: index + 1 }), resetScroll: false });
  };

  function jumpTo(path: string) {
    const key = path.split(".")[0];
    const index = steps.findIndex((step) => step.key === key);
    const id = fieldId(path);
    if (index === stepIndex && view === "eingaben" && focusField(id)) return;
    setView("eingaben");
    pendingFocus.current = id;
    if (index !== stepIndex) goToStep(index);
  }

  function showMissing() {
    const first = errors[0];
    if (!first) return;
    setRevealAll(true);
    jumpTo(fieldPath(first));
  }

  function showInvalid(
    action: "render" | "dmsStore" | "dvelopStore",
    details: { property?: string; message?: string }[],
  ) {
    const fieldErrors = details.flatMap(({ property, message = "" }) =>
      property ? [{ property, message, stack: `${property} ${message}`, name: "server" }] : [],
    );
    setServerErrors(fieldErrors);
    const first = fieldErrors[0];
    if (first) jumpTo(fieldPath(first));
    const other = details.flatMap(({ property, message }) => (property || !message ? [] : [message]));
    toast.add({
      ...errorToast(action, 422),
      description: [fieldErrors.length > 0 ? actionErrors[action][422] : "", ...other].filter(Boolean).join(" "),
    });
  }

  async function generate() {
    setGenerating(true);
    const response = await api.api.v1.render
      .$post({ json: { templateRepoId, templateId, payload: formData } })
      .catch(() => undefined);
    const renderId = response?.ok ? response.headers.get("X-Render-Id") : null;
    if (renderId) {
      removeDraft(draftKey, { formData, alterationText });
      await navigate({ to: "/fertig/$documentId", params: { documentId: renderId } });
      return;
    }
    setGenerating(false);
    if (response?.status === 422) {
      const failure = await response.json();
      showInvalid("render", "details" in failure ? failure.details : []);
      return;
    }
    toast.add(errorToast("render", response?.status));
  }

  async function store(dmsAdapter: string) {
    setStoring(true);
    retryRenderId.current ??= crypto.randomUUID();
    writeDraft(draftKey, { schema, source: draftSource, formData, alterationText, renderId: retryRenderId.current });
    const response = await api.api.v1.dms.store
      .$post({
        json: {
          templateRepoId,
          templateId,
          payload: formData,
          renderId: retryRenderId.current,
          ...(alfresco &&
            (alfresco.isFolder
              ? { parentId: alfresco.objectId }
              : { target: "version" as const, objectId: alfresco.objectId, expectedVersion: alfresco.versionId })),
        },
      })
      .catch(() => undefined);
    if (response?.status === 422) {
      setStoring(false);
      showInvalid("dmsStore", (await response.json()).details);
      return;
    }
    if (!response?.ok) {
      const failure: unknown = await response?.json().catch(() => undefined);
      setStoring(false);
      if (isRecord(failure) && failure.reason === "in-progress") {
        toast.add({
          type: "info",
          title: "Paperless verarbeitet das PDF noch.",
          description: "Versuch es gleich noch einmal, um den Stand der Ablage abzurufen.",
        });
        return;
      }
      if (alfresco && isRecord(failure) && failure.partial === true) {
        removeDraft(draftKey, { formData, alterationText });
        setWriteIssue(
          "Das PDF ist gespeichert. Prüfe die Metadaten und die Sperre in Alfresco, bevor du weiterarbeitest.",
        );
        return;
      }
      if (alfresco && (response?.status === 409 || response?.status === 403)) {
        setWriteIssue(
          "Das Ziel wurde geändert, ist gesperrt oder dir fehlt das Schreibrecht. Sichere deine Eingaben als PDF und öffne das Ziel erneut in Alfresco.",
        );
        return;
      }
      toast.add(errorToast("dmsStore", response?.status));
      return;
    }
    const stored = await response.json();
    removeDraft(draftKey, { formData, alterationText });
    const document = saveDocument({
      templateRepoId,
      templateId,
      title,
      fileName: stored.fileName ?? `${templateId}.pdf`,
      payload: formData,
      manifest: undefined,
      dms: { adapter: dmsAdapter, objectId: stored.objectId, href: stored.href, versionId: stored.versionId },
    });
    await navigate({ to: "/fertig/$documentId", params: { documentId: document.id } });
  }

  async function storeInDvelop(form: NonNullable<typeof dvelopForm>) {
    setStoring(true);
    try {
      const valueAt = (data: FormData, path: string) =>
        path.split(".").reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), data);
      const internalChanges = isVersion
        ? form.fields.flatMap(({ path, internal }) =>
            internal && JSON.stringify(valueAt(initialFormData, path)) !== JSON.stringify(valueAt(formData, path))
              ? [path]
              : [],
          )
        : undefined;
      const request = {
        templateRepoId,
        contextDocId: form.context.objectId,
        bindingId: form.binding.bindingId,
        mode: isVersion ? ("version" as const) : ("new" as const),
        payload: formData,
        fileName: `${templateId}.pdf`,
        expectedVersion: search.version,
        alterationText: alterationText.trim() || undefined,
        internalChanges,
      };
      const keyBytes = new TextEncoder().encode(JSON.stringify([form.context.repoId, request]));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", keyBytes));
      const storageKey = `neoreport-dvelop:${Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const renderId = sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
      sessionStorage.setItem(storageKey, renderId);
      const response = await repos.documents.$post({
        param: objectParam(form.context.repoId),
        json: { ...request, renderId },
      });
      if (response.status === 409) {
        const conflict = await response.json();
        setStoring(false);
        if (conflict.reason === "request-changed") {
          sessionStorage.removeItem(storageKey);
          toast.add(errorToast("dvelopStore", 409));
          return;
        }
        setDvelopState(conflict.reason === "dms-review-required" ? { renderId: conflict.renderId } : "conflict");
        return;
      }
      if (response.status === 401) {
        setStoring(false);
        setDvelopState("expired");
        return;
      }
      if (response.status === 422) {
        setStoring(false);
        showInvalid("dvelopStore", (await response.json()).details);
        return;
      }
      if (!response.ok) {
        setStoring(false);
        toast.add(errorToast("dvelopStore", response.status));
        return;
      }
      const stored = await response.json();
      removeDraft(draftKey, { formData, alterationText });
      const document = saveDocument({
        templateRepoId,
        templateId,
        title,
        fileName: `${templateId}.pdf`,
        payload: formData,
        manifest: undefined,
        dms: { adapter: "dvelop", repoId: form.context.repoId, ...stored },
      });
      await navigate({ to: "/fertig/$documentId", params: { documentId: document.id } });
      sessionStorage.removeItem(storageKey);
    } catch {
      setStoring(false);
      toast.add(errorToast("dvelopStore"));
    }
  }

  const internal = next ? [] : internalFields(schemaUtils, schema, formData);
  const busy = generating || storing;
  const actions = (
    <>
      {dvelopForm && storesInDvelop ? (
        <Button
          variant="outline"
          size="lg"
          disabled={!complete || busy}
          focusableWhenDisabled={busy}
          onClick={() => storeInDvelop(dvelopForm)}
        >
          {storing ? <Spinner data-icon="inline-start" /> : <FolderInput data-icon="inline-start" />}
          {storing ? "Wird in d.velop abgelegt…" : isVersion ? "Als neue Version ablegen" : "In d.velop ablegen"}
        </Button>
      ) : null}
      {adapter && storesInDms ? (
        <Button
          variant="outline"
          size="lg"
          disabled={!complete || busy}
          focusableWhenDisabled={busy}
          onClick={() => store(adapter)}
        >
          {storing ? <Spinner data-icon="inline-start" /> : <FolderInput data-icon="inline-start" />}
          {storing
            ? "Wird im DMS abgelegt…"
            : alfresco
              ? alfresco.isFolder
                ? "In Alfresco ablegen"
                : "Als neue Version ablegen"
              : "Im DMS ablegen"}
        </Button>
      ) : null}
      <Button size="lg" disabled={!complete || busy} focusableWhenDisabled={busy} onClick={generate}>
        {generating ? <Spinner data-icon="inline-start" /> : <FileText data-icon="inline-start" />}
        {generating ? "PDF wird erzeugt…" : "PDF erzeugen"}
      </Button>
    </>
  );
  const missingButton = (className?: string) =>
    complete ? null : (
      <Button variant="outline" size="lg" className={className} onClick={showMissing}>
        <CircleAlert data-icon="inline-start" className="text-warning" />
        {missingText(errors.length)}
      </Button>
    );

  return (
    <main className={`${page} flex flex-col gap-6`}>
      <Link
        to="/"
        search={{ alfrescoFolder: alfresco?.isFolder ? alfresco.objectId : undefined }}
        className={buttonVariants({
          variant: "ghost",
          size: "sm",
          className: "-ml-2 self-start text-muted-foreground",
        })}
      >
        <ChevronLeft data-icon="inline-start" />
        Alle Vorlagen
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1
            ref={discarded ? focusHeading : undefined}
            tabIndex={-1}
            className="text-3xl font-bold tracking-[-0.03em] outline-none"
          >
            {title}
          </h1>
          {schema.description ? (
            <p title={schema.description} className="line-clamp-2 text-muted-foreground">
              {schema.description}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-md:hidden">
          {missingButton()}
          {actions}
        </div>
      </div>

      {dvelop && search.repoId && search.docId ? (
        <div inert={busy}>
          <DvelopBanner
            form={dvelop}
            state={dvelopState}
            isVersion={isVersion}
            relogin={clientUrl(search.repoId, search.docId, dvelopMode)}
            reload={{ repoId: search.repoId, docId: search.docId }}
            alterationText={alterationText}
            onAlterationText={setAlterationText}
          />
        </div>
      ) : null}

      {alfresco ? (
        <Alert variant={writeIssue ? "destructive" : "default"}>
          <FolderInput />
          <AlertTitle>
            {alfresco.isFolder ? "Alfresco-Ordner" : `Alfresco · Version ${alfresco.versionId}`} · {alfresco.name}
          </AlertTitle>
          <AlertDescription>
            {writeIssue ??
              (!canStore || !alfresco.canWrite
                ? "Du kannst hier nur lesen. Das Ziel ist gesperrt oder du hast kein Schreibrecht."
                : alfresco.isFolder
                  ? "Prüfe die Angaben aus dem Ordner vor der Ablage."
                  : "Die bisherige Version bleibt in Alfresco erhalten.")}
          </AlertDescription>
        </Alert>
      ) : prefill ? (
        <Alert>
          <FileInput />
          <AlertTitle>Aus dem DMS übernommen</AlertTitle>
          <AlertDescription>
            Felder mit Werten aus Dokument <span className="font-mono">{prefill.context.objectId}</span> sind
            vorausgefüllt. Prüf sie, bevor du das PDF erzeugst.
          </AlertDescription>
        </Alert>
      ) : null}

      {restored ? (
        <Alert>
          <RotateCcw />
          <AlertTitle>Entwurf wiederhergestellt</AlertTitle>
          <AlertDescription>
            Deine letzten Eingaben sind wieder da. NeoReport löscht den Entwurf, wenn du dich abmeldest oder den Tab
            schließt.
          </AlertDescription>
          <Button variant="outline" size="sm" className={alertAction} disabled={busy} onClick={onDiscard}>
            Entwurf verwerfen
          </Button>
        </Alert>
      ) : null}

      {missingInternal.length > 0 ? (
        <Alert>
          <Info />
          <AlertTitle>Interne Angaben stehen nicht im PDF</AlertTitle>
          <AlertDescription>Trag sie bei Bedarf neu ein: {titles(missingInternal)}.</AlertDescription>
        </Alert>
      ) : null}

      <ToggleGroup
        aria-label="Ansicht"
        value={[view]}
        onValueChange={([selected]) => {
          if (selected === "eingaben" || selected === "vorschau") setView(selected);
        }}
        className="w-full gap-0 bg-secondary p-[3px] md:hidden"
      >
        <ToggleGroupItem
          value="eingaben"
          className="h-9 flex-1 gap-1.5 rounded-md aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:h-11"
        >
          <Pencil />
          Eingaben
        </ToggleGroupItem>
        <ToggleGroupItem
          value="vorschau"
          className="h-9 flex-1 gap-1.5 rounded-md aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:h-11"
        >
          <Eye />
          Vorschau
        </ToggleGroupItem>
      </ToggleGroup>
      {missingButton("w-full md:hidden")}

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Eingaben" className={cn("flex flex-col gap-6", view === "vorschau" && "max-md:hidden")}>
          <ol
            ref={stepList}
            aria-label="Schritte"
            className="-mx-4 -mt-1 flex gap-2 overflow-x-auto px-4 py-1 md:m-0 md:grid md:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] md:overflow-visible md:p-0"
          >
            {steps.map((step, index) => {
              const missing = missingIn(step.key);
              const isCurrent = index === stepIndex;
              const done = !isCurrent && missing === 0;
              return (
                <li key={step.key} className="w-52 shrink-0 md:w-auto">
                  <button
                    type="button"
                    title={step.label}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(index)}
                    className={cn(
                      "flex h-full w-full flex-col items-start gap-1 rounded-md border p-3 text-left outline-none hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid active:bg-muted",
                      isCurrent && "border-primary bg-primary/5 hover:bg-primary/5 active:bg-primary/10",
                    )}
                  >
                    <span className="flex w-full items-start gap-2 text-sm font-semibold">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs",
                          done && "bg-success/15 text-success",
                          isCurrent && "bg-primary text-primary-foreground",
                          !done && !isCurrent && "bg-secondary",
                        )}
                      >
                        {done ? <Check className="size-3.5" /> : index + 1}
                      </span>
                      <span className="min-w-0 truncate md:line-clamp-2 md:whitespace-normal">{step.label}</span>
                    </span>
                    <span className={cn("mt-auto text-xs", missing > 0 ? "text-warning" : "text-muted-foreground")}>
                      {missing > 0 ? missingText(missing) : "Vollständig"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* WHY: changes made while the PDF is on its way would miss the PDF and be lost with the draft */}
          <div inert={busy}>
            <Form
              // WHY: rjsf renders a changed step in its own later update, after the pending focus effect ran
              key={current.key}
              tagName="div"
              schema={formSchema}
              uiSchema={uiSchema}
              formData={formData}
              experimental_defaultFormStateBehavior={defaultFormStateBehavior}
              formContext={{ step: current.key, focus: setActiveField }}
              validator={validator}
              fields={fields}
              templates={templates}
              widgets={widgets}
              extraErrors={toErrorSchema(shown)}
              showErrorList={false}
              onChange={(event) => {
                retryRenderId.current = undefined;
                setServerErrors([]);
                setFormData(event.formData ?? {});
              }}
              onBlur={(id) => {
                if (!touched.has(id)) setTouched((previous) => new Set(previous).add(id));
              }}
            />
          </div>

          {next ? null : (
            <p className="text-sm text-muted-foreground">
              {storesInDvelop
                ? "Du lädst das PDF nach dem Erzeugen herunter oder legst es direkt in d.velop ab."
                : storesInDms
                  ? "Du lädst das PDF nach dem Erzeugen herunter oder legst es direkt im DMS ab."
                  : "Nach dem Erzeugen lädst du das PDF herunter."}{" "}
              Deine Eingaben stecken im PDF{internal.length > 0 ? `, nur interne nicht (${titles(internal)})` : ""}. Du
              kannst es später weiterbearbeiten.
            </p>
          )}

          <div className="flex flex-wrap items-start justify-between gap-3 border-t pt-5">
            {stepIndex > 0 ? (
              <Button variant="outline" size="lg" onClick={() => goToStep(stepIndex - 1)}>
                <ChevronLeft data-icon="inline-start" />
                Zurück
              </Button>
            ) : (
              <span />
            )}
            {next ? (
              <Button size="lg" onClick={() => goToStep(stepIndex + 1)}>
                Weiter
                <ChevronRight data-icon="inline-end" />
              </Button>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">{actions}</div>
            )}
          </div>
        </section>

        <Preview
          templateId={templateId}
          templateRepoId={templateRepoId}
          templatePath={templatePath}
          title={title}
          schemaUtils={schemaUtils}
          example={example}
          formData={formData}
          activeField={activeField}
          onSelect={jumpTo}
          className={cn(view === "eingaben" && "max-md:hidden")}
        />
      </div>
    </main>
  );
}

function TemplateNotFound({ templateId }: { templateId: string }) {
  useDocumentTitle("Vorlage nicht gefunden");

  return (
    <main className={page}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>
            <h1>Vorlage nicht gefunden</h1>
          </EmptyTitle>
          <EmptyDescription>Die Vorlage „{templateId}“ gibt es im Vorlagen-Repository nicht (mehr).</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            Alle Vorlagen
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}

export function FormularPage() {
  const { templateRepoId, templateId } = useParams({ from: "/app/vorlagen/$templateRepoId/$templateId" });
  const navigate = useNavigate({ from: "/vorlagen/$templateRepoId/$templateId" });
  const template = useLoaderData({ from: "/app/vorlagen/$templateRepoId/$templateId" });
  const [discardedKey, setDiscardedKey] = useState<string>();
  if (!template) return <TemplateNotFound templateId={templateId} />;
  const { draftKey } = template;
  const discarded = discardedKey === draftKey;

  return (
    <TemplateForm
      // WHY: inputs of an older template may hold a field that the new one no longer shows or marks as internal
      key={JSON.stringify([draftKey, discarded, template.schema])}
      templateRepoId={templateRepoId}
      templateId={templateId}
      {...template}
      draft={discarded ? undefined : template.draft}
      discarded={discarded}
      onDiscard={() => {
        setDiscardedKey(draftKey);
        void navigate({ search: (previous) => ({ ...previous, schritt: undefined }), replace: true });
      }}
    />
  );
}
