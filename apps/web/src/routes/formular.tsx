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
  FileInput,
  FileText,
  FolderInput,
  FolderOpen,
  LogIn,
  RefreshCw,
} from "lucide-react";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { fieldId, templates, transformErrors, validator, widgets } from "@/components/rjsf";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { api, me } from "@/lib/api";
import { saveDocument } from "@/lib/documents";
import { clientUrl, type DvelopForm, objectParam, repos } from "@/lib/dvelop";
import { renderPreview } from "@/lib/preview";
import { withRequiredExamples } from "@/lib/preview-payload";

type FormData = Record<string, unknown>;

const uiSchema = { "ui:submitButtonOptions": { norender: true } };

function stepOf(error: RJSFValidationError): string {
  return error.property?.split(".")[1] ?? "";
}

function fieldIdOf(error: RJSFValidationError): string {
  return fieldId(error.property?.slice(1) ?? "");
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

function focusField(id: string) {
  const target = document.getElementById(id) ?? document.getElementById(`${id}-0`);
  const control = target?.matches("input, select, textarea, button")
    ? target
    : target?.querySelector<HTMLElement>("input, select, textarea, button");
  control?.focus();
}

function Preview({
  templateId,
  title,
  schemaUtils,
  example,
  formData,
}: {
  templateId: string;
  title: string;
  schemaUtils: SchemaUtilsType;
  example: unknown;
  formData: FormData;
}) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const payload = withRequiredExamples(schemaUtils, schemaUtils.getRootSchema(), formData, example);
        const svg = await renderPreview(templateId, payload);
        if (!current) return;
        setUrl(URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })));
        setFailed(false);
      } catch (error) {
        console.error(error);
        if (current) setFailed(true);
      }
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [templateId, schemaUtils, example, formData]);

  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);

  return (
    <section aria-label="Vorschau" className="flex flex-col gap-3 lg:sticky lg:top-6">
      <p aria-live="polite" className={cn("text-sm", failed ? "text-warning" : "text-muted-foreground")}>
        {failed
          ? "Die Vorschau passt noch nicht zu allen Eingaben. Prüfe die markierten Felder."
          : url
            ? "Felder, die noch fehlen, zeigt die Vorschau mit Beispielwerten."
            : "Vorschau wird geladen…"}
      </p>
      <div className="max-h-[calc(100svh-6rem)] overflow-auto rounded-xl bg-white ring-1 ring-foreground/10">
        {url ? (
          <img src={url} alt={`Vorschau: ${title}`} className="w-full" />
        ) : (
          <div className="flex aspect-[210/297] items-center justify-center">
            <Spinner />
          </div>
        )}
      </div>
    </section>
  );
}

function TemplateForm({
  templateId,
  schema,
  example,
  documentPayload,
  dms,
  prefill,
  prefillFailed,
  dvelop,
}: {
  templateId: string;
  schema: RJSFSchema;
  example: unknown;
  documentPayload?: FormData;
  dms: { adapter?: string };
  prefill?: { context: { objectId: string }; payload: FormData };
  prefillFailed?: boolean;
  dvelop?: DvelopForm;
}) {
  const search = useSearch({ from: "/app/vorlagen/$templateId" });
  const navigate = useNavigate({ from: "/vorlagen/$templateId" });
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
  const [formData, setFormData] = useState<FormData>(() => {
    const defaults = schemaUtils.getDefaultFormState(
      schema,
      search.version && dvelopForm
        ? dvelopForm.payload
        : (documentPayload ?? prefill?.payload ?? dvelopForm?.payload ?? {}),
    );
    return defaults && !Array.isArray(defaults) ? defaults : {};
  });
  const initialFormData = useRef(formData);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [storing, setStoring] = useState(false);
  const pendingFocus = useRef<string | undefined>(undefined);
  // WHY: a retry under the same render id lets the DMS uniqueTag prevent a duplicate
  const retryRenderId = useRef<string | undefined>(undefined);
  const [dmsErrors, setDmsErrors] = useState<RJSFValidationError[]>([]);
  const [alterationText, setAlterationText] = useState("");
  const [dvelopState, setDvelopState] = useState<"expired" | "conflict" | { renderId: string }>();
  const { adapter } = dms;
  const canStore = use(me)?.role !== "reader";
  const isVersion = Boolean(search.version);
  const dvelopMode = isVersion ? "edit" : "create";

  useEffect(() => {
    if (!prefillFailed) return;
    toast.add({
      type: "error",
      title: "Die Angaben aus dem DMS konnten nicht geladen werden.",
      description: "Du kannst das Formular trotzdem leer ausfüllen.",
    });
  }, [prefillFailed]);

  useEffect(() => {
    if (!pendingFocus.current) return;
    focusField(pendingFocus.current);
    pendingFocus.current = undefined;
  });

  const stepIndex = Math.min((search.schritt ?? 1) - 1, steps.length - 1);
  const current = steps[stepIndex];
  if (!current) throw new Error(`Template ${templateId} has no steps`);
  const next = steps[stepIndex + 1];

  const { errors } = validator.validateFormData(formData, formSchema, undefined, transformErrors);
  const shown = [
    ...errors.filter((error) => revealAll || visited.has(stepOf(error)) || touched.has(fieldIdOf(error))),
    ...dmsErrors,
  ];
  const missingIn = (key: string) => errors.filter((error) => stepOf(error) === key).length;
  const complete = errors.length === 0;

  const goToStep = (index: number) => {
    if (!steps[index]) return;
    setVisited((previous) => new Set(previous).add(current.key));
    void navigate({ search: (previous) => ({ ...previous, schritt: index + 1 }), resetScroll: false });
  };

  function showMissing() {
    const first = errors[0];
    if (!first) return;
    setRevealAll(true);
    pendingFocus.current = fieldIdOf(first);
    goToStep(steps.findIndex((step) => step.key === stepOf(first)));
  }

  async function generate() {
    setGenerating(true);
    try {
      const response = await api.api.v1.render.$post({ json: { templateId, payload: formData } });
      if (response.status === 507) throw new Error("Das PDF ist größer als der gesamte PDF-Speicher.");
      if (!response.ok) throw new Error(`Die Render-API antwortet mit ${response.status}.`);
      const renderId = response.headers.get("X-Render-Id");
      if (!renderId) throw new Error("Die Render-API liefert keine Render-ID.");
      await navigate({ to: "/fertig/$documentId", params: { documentId: renderId } });
    } catch (error) {
      setGenerating(false);
      toast.add({
        type: "error",
        title: "Das PDF konnte nicht erzeugt werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
    }
  }

  async function store(dmsAdapter: string) {
    setStoring(true);
    try {
      const response = await api.api.v1.dms.store.$post({
        json: { templateId, payload: formData, renderId: retryRenderId.current },
      });
      if (!response.ok) {
        const failure: unknown = await response.json().catch(() => undefined);
        if (isRecord(failure) && typeof failure.renderId === "string") retryRenderId.current = failure.renderId;
        throw new Error(`Die API antwortet mit ${response.status}. Ein neuer Versuch legt kein Duplikat an.`);
      }
      const stored = await response.json();
      const document = saveDocument({
        templateId,
        title,
        fileName: `${templateId}.pdf`,
        payload: formData,
        manifest: undefined,
        dms: { adapter: dmsAdapter, objectId: stored.objectId, href: stored.href },
      });
      await navigate({ to: "/fertig/$documentId", params: { documentId: document.id } });
    } catch (error) {
      setStoring(false);
      toast.add({
        type: "error",
        title: "Das PDF konnte nicht im DMS abgelegt werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
    }
  }

  async function storeInDvelop(form: NonNullable<typeof dvelopForm>) {
    setStoring(true);
    try {
      const valueAt = (data: FormData, path: string) =>
        path.split(".").reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), data);
      const internalChanges = isVersion
        ? form.fields.flatMap(({ path, internal }) =>
            internal &&
            JSON.stringify(valueAt(initialFormData.current, path)) !== JSON.stringify(valueAt(formData, path))
              ? [path]
              : [],
          )
        : undefined;
      const request = {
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
        if (conflict.reason === "request-changed") {
          sessionStorage.removeItem(storageKey);
          throw new Error(
            "Der ursprüngliche Vorgang passt nicht zu diesen Eingaben. Prüf sie und sende das Formular erneut.",
          );
        }
        setStoring(false);
        setDvelopState(conflict.reason === "dms-review-required" ? { renderId: conflict.renderId } : "conflict");
        return;
      }
      if (response.status === 401) {
        setStoring(false);
        setDvelopState("expired");
        return;
      }
      if (response.status === 422) {
        const { details } = await response.json();
        const fieldErrors = details.flatMap(({ property, message = "" }) =>
          property ? [{ property, message, stack: `${property} ${message}`, name: "dms" }] : [],
        );
        setDmsErrors(fieldErrors);
        const first = fieldErrors[0];
        if (first) {
          pendingFocus.current = fieldIdOf(first);
          goToStep(steps.findIndex((step) => step.key === stepOf(first)));
        }
        const other = details.flatMap(({ property, message }) => (property || !message ? [] : [message]));
        throw new Error(
          [fieldErrors.length > 0 ? "Prüf die markierten Felder." : "", ...other].filter(Boolean).join(" "),
        );
      }
      if (response.status === 403) throw new Error("Du hast in NeoReport nur Leserechte.");
      if (!response.ok) {
        throw new Error(`d.velop antwortet mit Status ${response.status}.`);
      }
      const stored = await response.json();
      const document = saveDocument({
        templateId,
        title,
        fileName: `${templateId}.pdf`,
        payload: formData,
        manifest: undefined,
        dms: { adapter: "dvelop", repoId: form.context.repoId, ...stored },
      });
      await navigate({ to: "/fertig/$documentId", params: { documentId: document.id } });
      sessionStorage.removeItem(storageKey);
    } catch (error) {
      setStoring(false);
      toast.add({
        type: "error",
        title: "Das PDF konnte nicht in d.velop abgelegt werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
    }
  }

  const busy = generating || storing;
  const actions = (
    <>
      {dvelopForm && canStore && !dvelopState ? (
        <Button variant="outline" size="lg" disabled={!complete || busy} onClick={() => storeInDvelop(dvelopForm)}>
          {storing ? <Spinner data-icon="inline-start" /> : <FolderInput data-icon="inline-start" />}
          {storing ? "Wird in d.velop abgelegt…" : isVersion ? "Als neue Version ablegen" : "In d.velop ablegen"}
        </Button>
      ) : null}
      {adapter && adapter !== "dvelop" && canStore ? (
        <Button variant="outline" size="lg" disabled={!complete || busy} onClick={() => store(adapter)}>
          {storing ? <Spinner data-icon="inline-start" /> : <FolderInput data-icon="inline-start" />}
          {storing ? "Wird im DMS abgelegt…" : "Im DMS ablegen"}
        </Button>
      ) : null}
      <Button size="lg" disabled={!complete || busy} onClick={generate}>
        {generating ? <Spinner data-icon="inline-start" /> : <FileText data-icon="inline-start" />}
        {generating ? "PDF wird erzeugt…" : "PDF erzeugen"}
      </Button>
    </>
  );

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Link to="/" className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 self-start" })}>
            <ChevronLeft data-icon="inline-start" />
            Alle Vorlagen
          </Link>
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          {schema.description ? <p className="max-w-2xl text-muted-foreground">{schema.description}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {complete ? null : (
            <Button variant="outline" size="lg" onClick={showMissing}>
              <CircleAlert data-icon="inline-start" className="text-warning" />
              {missingText(errors.length)}
            </Button>
          )}
          {actions}
        </div>
      </div>

      {dvelop && search.repoId && search.docId ? (
        <DvelopBanner
          form={dvelop}
          state={dvelopState}
          isVersion={isVersion}
          relogin={clientUrl(search.repoId, search.docId, dvelopMode)}
          reload={{ repoId: search.repoId, docId: search.docId }}
          alterationText={alterationText}
          onAlterationText={setAlterationText}
        />
      ) : null}

      {prefill ? (
        <Alert>
          <FileInput />
          <AlertTitle>Aus dem DMS übernommen</AlertTitle>
          <AlertDescription>
            Felder mit Werten aus Dokument <span className="font-mono">{prefill.context.objectId}</span> sind
            vorausgefüllt. Prüf sie, bevor du das PDF erzeugst.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Eingaben" className="flex flex-col gap-6">
          <ol aria-label="Schritte" className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
            {steps.map((step, index) => {
              const missing = missingIn(step.key);
              const isCurrent = index === stepIndex;
              const done = !isCurrent && missing === 0;
              return (
                <li key={step.key}>
                  <button
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(index)}
                    className={cn(
                      "flex h-full w-full flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                      isCurrent && "border-primary bg-primary/5 hover:bg-primary/5",
                    )}
                  >
                    <span className="flex items-start gap-2 text-sm font-semibold">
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
                      {step.label}
                    </span>
                    <span className={cn("mt-auto text-xs", missing > 0 ? "text-warning" : "text-muted-foreground")}>
                      {missing > 0 ? missingText(missing) : "Vollständig"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <Form
            tagName="div"
            schema={formSchema}
            uiSchema={uiSchema}
            formData={formData}
            experimental_defaultFormStateBehavior={defaultFormStateBehavior}
            formContext={{ step: current.key }}
            validator={validator}
            templates={templates}
            widgets={widgets}
            extraErrors={toErrorSchema(shown)}
            showErrorList={false}
            onChange={(event) => {
              retryRenderId.current = undefined;
              setDmsErrors([]);
              setFormData(event.formData ?? {});
            }}
            onBlur={(id) => {
              if (!touched.has(id)) setTouched((previous) => new Set(previous).add(id));
            }}
          />

          {next ? null : (
            <p className="text-sm text-muted-foreground">
              {dvelopForm
                ? "Du lädst das PDF nach dem Erzeugen herunter oder legst es direkt in d.velop ab."
                : adapter && adapter !== "dvelop"
                  ? "Du lädst das PDF nach dem Erzeugen herunter oder legst es direkt im DMS ab."
                  : "Nach dem Erzeugen lädst du das PDF herunter."}{" "}
              Deine Eingaben stecken im PDF, du kannst es später weiterbearbeiten.
            </p>
          )}

          <div className="flex items-center justify-between gap-3 border-t pt-5">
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
              <div className="flex flex-wrap justify-end gap-3">{actions}</div>
            )}
          </div>
        </section>

        <Preview
          templateId={templateId}
          title={title}
          schemaUtils={schemaUtils}
          example={example}
          formData={formData}
        />
      </div>
    </main>
  );
}

function DvelopBanner({
  form,
  state,
  isVersion,
  relogin,
  reload,
  alterationText,
  onAlterationText,
}: {
  form: DvelopForm;
  state: "expired" | "conflict" | { renderId: string } | undefined;
  isVersion: boolean;
  relogin: string;
  reload: { repoId: string; docId: string };
  alterationText: string;
  onAlterationText: (text: string) => void;
}) {
  if (form.kind === "expired" || state === "expired") {
    return (
      <Alert variant="destructive">
        <LogIn />
        <AlertTitle>d.velop-Sitzung abgelaufen</AlertTitle>
        <AlertDescription>
          <p>Melde dich in d.velop neu an und starte das Dokument noch einmal aus dem Objekt.</p>
          <a href={relogin} className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}>
            Neu anmelden
          </a>
        </AlertDescription>
      </Alert>
    );
  }
  if (form.kind === "failed") {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>{form.title}</AlertTitle>
        <AlertDescription>{form.description}</AlertDescription>
      </Alert>
    );
  }
  if (state === "conflict") {
    return (
      <Alert variant="destructive">
        <RefreshCw />
        <AlertTitle>Das Dokument wurde inzwischen geändert</AlertTitle>
        <AlertDescription>
          <p>
            In d.velop gibt es eine neuere Version als die, die du bearbeitest. Lade die aktuelle Fassung und übertrage
            deine Änderungen dort.
          </p>
          <Link
            to="/dms/dvelop"
            search={{ ...reload, mode: "edit" }}
            className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}
          >
            Aktuelle Fassung laden
          </Link>
        </AlertDescription>
      </Alert>
    );
  }
  if (state && typeof state === "object") {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Ablage in d.velop prüfen</AlertTitle>
        <AlertDescription>
          NeoReport hat den Vorgang <span className="font-mono">{state.renderId}</span> gesperrt. Prüfe im DMS, ob das
          PDF bereits gespeichert wurde.
        </AlertDescription>
      </Alert>
    );
  }
  const { context, binding, missing } = form;
  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <FolderOpen />
        <AlertTitle>
          {isVersion
            ? `Neue Version von Dokument ${context.objectId}`
            : `Ablage in d.velop als ${binding.targetCategory.name}`}
        </AlertTitle>
        <AlertDescription>
          <p>
            Gestartet aus {context.category.name} <span className="font-mono">{context.objectId}</span>.{" "}
            {isVersion
              ? "Geänderte Angaben übernimmt d.velop in die Eigenschaften des Dokuments."
              : context.isFolder
                ? "NeoReport legt das PDF in dieser Akte ab und übernimmt die Angaben als Eigenschaften."
                : "NeoReport legt das PDF als eigenes Dokument ab und übernimmt die Angaben als Eigenschaften."}
          </p>
          {missing.length > 0 ? (
            <ul className="mt-2 list-disc pl-5">
              {missing.map((entry) => (
                <li key={entry.label}>
                  {entry.label}: {entry.message}
                </li>
              ))}
            </ul>
          ) : null}
        </AlertDescription>
      </Alert>
      {isVersion ? (
        <Field className="max-w-xl">
          <FieldLabel htmlFor="aenderungsgrund">Änderungsgrund</FieldLabel>
          <Input
            id="aenderungsgrund"
            maxLength={255}
            value={alterationText}
            onChange={(event) => onAlterationText(event.target.value)}
          />
          <FieldDescription>Steht in d.velop im Versionsverlauf. Optional.</FieldDescription>
        </Field>
      ) : null}
    </div>
  );
}

export function FormularPage() {
  const { templateId } = useParams({ from: "/app/vorlagen/$templateId" });
  const { dokument, repoId, docId, bindingId, version } = useSearch({ from: "/app/vorlagen/$templateId" });
  const template = useLoaderData({ from: "/app/vorlagen/$templateId" });
  if (template) {
    return (
      <TemplateForm
        key={JSON.stringify([templateId, dokument, repoId, docId, bindingId, version])}
        templateId={templateId}
        {...template}
      />
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Vorlage nicht gefunden</EmptyTitle>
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
