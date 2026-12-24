import { isRecord } from "@neoreport/shared/migrate";
import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useNavigate, useRouter } from "@tanstack/react-router";
import type { RJSFSchema } from "@rjsf/utils";
import type { InferResponseType } from "hono/client";
import { ChevronLeft, CircleAlert, ClipboardPaste, Download, FileText, FileUp, RotateCcw, Send } from "lucide-react";
import { type FormEvent, use, useEffect, useMemo, useRef, useState } from "react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { fieldPath, transformErrors, validator } from "@/components/rjsf";
import { page } from "@/components/route-fallbacks";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { api, appBase, me } from "@/lib/api";
import { batchStatus, batchStatuses, itemStatus, itemStatuses, targetLabels } from "@/lib/batch-status";
import { adminBatchStatuses } from "@/lib/admin-filters";
import { useDocumentTitle } from "@/lib/document-title";
import { actionErrors, errorToast } from "@/lib/error-texts";
import { formatDateTime, formatNumber, formatRelative } from "@/lib/format";

type Batch = InferResponseType<typeof api.api.v1.batches.$get, 200>[number];
type Target = Batch["target"];
type Detail = InferResponseType<typeof api.api.v1.batches.$post, 422>["details"][number] & { title?: string };
type Item = InferResponseType<(typeof api.api.v1.batches)[":batchId"]["$get"], 200>["items"][number];

function BatchStatusBadge({ batch }: { batch: Pick<Batch, "pending" | "failed" | "cancelled"> }) {
  const { label, variant } = batchStatuses[batchStatus(batch)];
  return <Badge variant={variant}>{label}</Badge>;
}

function BatchProgress({ batch }: { batch: Batch }) {
  const done = batch.total - batch.pending;
  const count = `${formatNumber(done)} von ${formatNumber(batch.total)}`;
  const failed = batch.failed > 0 ? `${formatNumber(batch.failed)} fehlgeschlagen` : undefined;
  return (
    <Progress
      value={done}
      max={batch.total}
      aria-label="Fortschritt"
      getAriaValueText={() => (failed ? `${count}, ${failed}` : count)}
      className="min-w-36 gap-1"
    >
      <span className="font-mono text-xs">
        {count}
        {failed ? <span className="text-destructive"> · {failed}</span> : null}
      </span>
    </Progress>
  );
}

type BatchRow = Batch & { title: string };

const helper = createColumnHelper<DataTableFeatures, BatchRow>();
const batchColumns = helper.columns([
  helper.accessor("createdAt", {
    header: "Gestartet",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col gap-1">
        <Link
          to="/serienbrief/$batchId"
          params={{ batchId: row.original.batchId }}
          data-row-link
          className="w-fit font-semibold underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <time dateTime={getValue()} title={formatDateTime(getValue())}>
            {formatRelative(getValue())}
          </time>
        </Link>
        <span className="font-mono text-xs leading-normal text-muted-foreground">
          {row.original.batchId.slice(0, 8)}
        </span>
      </span>
    ),
  }),
  helper.accessor("title", {
    header: "Vorlage",
    cell: ({ getValue }) => (
      <span className="line-clamp-2" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  helper.accessor((batch) => targetLabels[batch.target], { id: "ziel", header: "Ziel" }),
  helper.accessor((batch) => (batch.total - batch.pending) / batch.total, {
    id: "fortschritt",
    header: "Fortschritt",
    cell: ({ row }) => <BatchProgress batch={row.original} />,
  }),
  helper.accessor((batch) => adminBatchStatuses.indexOf(batchStatus(batch)), {
    id: "status",
    header: "Status",
    cell: ({ row }) => <BatchStatusBadge batch={row.original} />,
  }),
]);

const batchSortOptions = [
  { label: "Gestartet, neueste zuerst", id: "createdAt", desc: true },
  { label: "Gestartet, älteste zuerst", id: "createdAt", desc: false },
  { label: "Vorlage, A–Z", id: "title", desc: false },
  { label: "Vorlage, Z–A", id: "title", desc: true },
  { label: "Status", id: "status", desc: false },
];

function parseRecipients(text: string): Record<string, unknown>[] | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.length > 0 && value.every(isRecord) ? value : undefined;
  } catch {
    return undefined;
  }
}

const maxRecipients = 200;

function recipientErrors(payloads: Record<string, unknown>[], schema: RJSFSchema): Detail[] {
  return payloads.flatMap((payload, index) =>
    validator
      .validateFormData(payload, schema, undefined, (errors) => transformErrors(errors, schema))
      .errors.map((error) => ({
        index,
        title: error.title,
        property: fieldPath(error),
        message:
          error.name === "type" && error.params.type === "string"
            ? "Gib einen Text in Anführungszeichen ein."
            : error.message,
      })),
  );
}

export function SerienbriefPage() {
  const { templates, dms, batches } = useLoaderData({ from: "/app/serienbrief" });
  const canWrite = use(me)?.role !== "reader";
  const navigate = useNavigate();
  const [selection, setSelection] = useState("");
  const selected = templates.find((item) => `${item.templateRepoId}/${item.id}` === selection) ?? templates[0];
  const templateRepoId = selected?.templateRepoId ?? "";
  const templateId = selected?.id ?? "";
  const [target, setTarget] = useState<Target>("download");
  const [recipients, setRecipients] = useState("");
  const [recipientsError, setRecipientsError] = useState<string>();
  const [details, setDetails] = useState<Detail[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // WHY: resending the same ID after a lost response returns the running batch instead of starting a second one
  const attempt = useRef({ inputs: "", batchId: "" });
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Serienbrief");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  const rows = useMemo(() => {
    const titles = new Map(
      templates.map((template) => [
        `${template.templateRepoId}/${template.id}`,
        `${template.repositoryName} / ${template.title}`,
      ]),
    );
    return batches.map((batch) => ({
      ...batch,
      title: titles.get(`${batch.templateRepoId}/${batch.templateId}`) ?? batch.templateId,
    }));
  }, [templates, batches]);

  async function insertExample() {
    try {
      const response = await api.api.v1.templates[":templateRepoId"][":templateId"].$get({
        param: { templateRepoId, templateId },
      });
      if (!response.ok) {
        toast.add(errorToast("example", response.status));
        return;
      }
      const { example } = await response.json();
      if (example === undefined) {
        toast.add(errorToast("example", 404));
        return;
      }
      setRecipients(JSON.stringify([example, example], null, 2));
      setRecipientsError(undefined);
    } catch {
      toast.add(errorToast("example"));
    }
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    setRecipients(await file.text());
    setRecipientsError(undefined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canWrite) return;
    const payloads = parseRecipients(recipients);
    const problem = !payloads
      ? "Gib ein JSON-Array mit mindestens einem Objekt pro Empfänger an."
      : payloads.length > maxRecipients
        ? `Erlaubt sind höchstens ${maxRecipients} Empfänger, hier sind es ${formatNumber(payloads.length)}. Teile sie auf mehrere Serienbriefe auf.`
        : undefined;
    setRecipientsError(problem);
    setDetails([]);
    if (!payloads || problem) return;
    const inputs = JSON.stringify([templateRepoId, templateId, target, recipients]);
    if (attempt.current.inputs !== inputs) attempt.current = { inputs, batchId: crypto.randomUUID() };
    const { batchId } = attempt.current;
    setSubmitting(true);
    try {
      const template = await api.api.v1.templates[":templateRepoId"][":templateId"].schema.$get({
        param: { templateRepoId, templateId },
      });
      if (!template.ok) {
        toast.add(errorToast("batchStart", template.status));
        return;
      }
      const invalid = recipientErrors(payloads, (await template.json()) as RJSFSchema);
      if (invalid.length > 0) {
        setDetails(invalid);
        return;
      }
      const response = await api.api.v1.batches.$post({
        json: { batchId, templateRepoId, templateId, target, items: payloads.map((payload) => ({ payload })) },
      });
      if (response.status === 422) {
        setDetails((await response.json()).details);
        return;
      }
      if (response.status === 413) {
        setRecipientsError(actionErrors.batchStart[413]);
        return;
      }
      if (response.status !== 202) {
        toast.add(errorToast("batchStart", response.status));
        return;
      }
      const batch = await response.json();
      toast.add({
        type: "success",
        title: "Serienbrief gestartet",
        description: `${formatNumber(batch.total)} Empfänger werden im Hintergrund verarbeitet.`,
      });
      await navigate({ to: "/serienbrief/$batchId", params: { batchId: batch.batchId } });
    } catch {
      toast.add(errorToast("batchStart"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={`${page} flex flex-col gap-6`}>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          Serienbrief
        </h1>
        <p className="text-muted-foreground">
          Eine Vorlage, viele Empfänger: Jeder Eintrag wird einzeln geprüft, im Hintergrund erzeugt und bei Fehlern
          automatisch wiederholt.
        </p>
      </header>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Neuen Serienbrief starten</h2>
          </CardTitle>
          <CardDescription>
            {!templates.length
              ? dms.adapter === "dvelop"
                ? "Für Serienbriefe brauchst du eine Freigabe über eine manuelle oder bestätigte OIDC-Mitgliedschaft."
                : "Keine Vorlage für Serienbriefe freigegeben."
              : canWrite
                ? `Bis zu ${maxRecipients} Empfänger pro Serienbrief.`
                : "Mitglieder und Admins können Serienbriefe starten."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void submit(event)}>
            {/* WHY: the fieldset dims the column once like the mock, so its controls opt out of dimming themselves */}
            <fieldset disabled={!canWrite || !templates.length} className="min-w-0 disabled:opacity-50">
              <FieldGroup className="gap-6">
                <Field>
                  <FieldLabel htmlFor="serienbrief-vorlage">Vorlage</FieldLabel>
                  <NativeSelect
                    id="serienbrief-vorlage"
                    value={`${templateRepoId}/${templateId}`}
                    onChange={(event) => setSelection(event.target.value)}
                    className="w-full max-w-sm has-[select:disabled]:opacity-100"
                  >
                    {templates.map((template) => (
                      <NativeSelectOption
                        key={`${template.templateRepoId}/${template.id}`}
                        value={`${template.templateRepoId}/${template.id}`}
                      >
                        {template.repositoryName} / {template.title}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <FieldSet>
                  <FieldLegend variant="label" className="mb-2">
                    Ergebnis
                  </FieldLegend>
                  <RadioGroup
                    value={target}
                    onValueChange={(value) => setTarget(value === "create" ? "create" : "download")}
                    disabled={!canWrite}
                    className="flex flex-wrap"
                  >
                    <FieldLabel variant="option" htmlFor="ziel-download" className="grow basis-60">
                      <Field orientation="horizontal">
                        <RadioGroupItem id="ziel-download" value="download" />
                        <FieldContent>
                          <FieldTitle>Als PDF-Dateien erzeugen</FieldTitle>
                          <FieldDescription>Jedes PDF lässt sich danach einzeln herunterladen.</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                    {dms.adapter === "paperless" ? (
                      <FieldLabel variant="option" htmlFor="ziel-dms" className="grow basis-60">
                        <Field orientation="horizontal">
                          <RadioGroupItem id="ziel-dms" value="create" />
                          <FieldContent>
                            <FieldTitle>Im DMS ablegen</FieldTitle>
                            <FieldDescription>Jedes PDF landet als eigenes Dokument im DMS.</FieldDescription>
                          </FieldContent>
                        </Field>
                      </FieldLabel>
                    ) : null}
                  </RadioGroup>
                </FieldSet>
                <Field data-invalid={recipientsError ? true : undefined}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <FieldLabel htmlFor="serienbrief-empfaenger">Empfänger als JSON-Array</FieldLabel>
                    <span className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="disabled:opacity-100"
                        onClick={() => void insertExample()}
                      >
                        <ClipboardPaste data-icon="inline-start" />
                        Beispieldaten einfügen
                      </Button>
                      <label
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                          className:
                            "cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid has-disabled:pointer-events-none",
                        })}
                      >
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="sr-only"
                          onChange={(event) => {
                            void loadFile(event.target.files?.[0]);
                            event.target.value = "";
                          }}
                        />
                        <FileUp data-icon="inline-start" />
                        JSON-Datei laden
                      </label>
                    </span>
                  </div>
                  <Textarea
                    id="serienbrief-empfaenger"
                    value={recipients}
                    onChange={(event) => setRecipients(event.target.value)}
                    aria-invalid={recipientsError ? true : undefined}
                    aria-describedby={
                      recipientsError ? "serienbrief-empfaenger-fehler" : "serienbrief-empfaenger-hilfe"
                    }
                    spellCheck={false}
                    wrap="off"
                    placeholder='[{ "kunde": { … } }, { "kunde": { … } }]'
                    className="max-h-96 min-h-40 font-mono disabled:bg-transparent disabled:opacity-100 md:text-[13px] dark:disabled:bg-transparent"
                  />
                  {recipientsError ? (
                    <FieldError id="serienbrief-empfaenger-fehler">{recipientsError}</FieldError>
                  ) : (
                    <FieldDescription id="serienbrief-empfaenger-hilfe">
                      Ein Objekt pro Empfänger, aufgebaut wie die Eingaben im Formular.
                    </FieldDescription>
                  )}
                </Field>
                {details.length > 0 ? (
                  <Alert variant="destructive">
                    <CircleAlert />
                    <AlertTitle>Nicht alle Empfänger passen zur Vorlage</AlertTitle>
                    <AlertDescription>
                      <ul className="flex flex-col gap-1">
                        {details.slice(0, 10).map((detail) => (
                          <li key={`${detail.index}${detail.property}${detail.message}`}>
                            Empfänger {detail.index + 1}: {detail.title}{" "}
                            {detail.property ? <span className="font-mono">({detail.property})</span> : null}{" "}
                            {detail.message}
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                ) : null}
                <div>
                  <Button
                    type="submit"
                    size="lg"
                    disabled={!canWrite || submitting || !templateId}
                    focusableWhenDisabled={submitting}
                  >
                    {submitting ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />}
                    {submitting ? "Wird gestartet…" : "Serienbrief starten"}
                  </Button>
                </div>
              </FieldGroup>
            </fieldset>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Deine Serienbriefe</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            label="Deine Serienbriefe"
            columns={batchColumns}
            data={rows}
            getRowId={(batch) => batch.batchId}
            unit={["Serienbrief", "Serienbriefen"]}
            emptyText="Noch keine Serienbriefe."
            search={{
              placeholder: "Vorlage oder ID suchen",
              emptyText: "Kein Serienbrief passt zur Suche.",
              text: (batch) => `${batch.title} ${batch.batchId}`,
            }}
            initialSorting={batchSortOptions[0]}
            sortOptions={batchSortOptions}
            stacked
          />
        </CardContent>
      </Card>
    </main>
  );
}

const itemHelper = createColumnHelper<DataTableFeatures, Item>();

function itemColumns(batchId: string, target: Target) {
  return itemHelper.columns([
    itemHelper.accessor("fileName", {
      header: "Datei",
      cell: ({ getValue }) => <span className="font-mono break-all">{getValue()}</span>,
    }),
    itemHelper.accessor((item) => Object.values(itemStatuses).indexOf(itemStatus(item)), {
      id: "status",
      header: "Status",
      sortDescFirst: false,
      cell: ({ row }) => {
        const { label, variant } = itemStatus(row.original);
        return <Badge variant={variant}>{label}</Badge>;
      },
    }),
    itemHelper.display({
      id: "ergebnis",
      header: "Ergebnis",
      cell: ({ row }) => {
        const item = row.original;
        if (item.error) {
          return (
            <span className={item.status === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
              {item.error}
            </span>
          );
        }
        if (item.status !== "succeeded") return <span className="text-muted-foreground">–</span>;
        if (target === "create") {
          return (
            <span className="text-sm">
              Im DMS · <span className="font-mono">{item.dmsObjectId}</span>
            </span>
          );
        }
        if (!item.pdfAvailable) return <span className="text-sm text-muted-foreground">PDF nicht mehr verfügbar</span>;
        return (
          <a
            href={`${appBase}api/v1/batches/${batchId}/items/${item.id}/pdf`}
            download={item.fileName}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download data-icon="inline-start" />
            PDF herunterladen
          </a>
        );
      },
    }),
  ]);
}

const itemSortOptions = [
  { label: "Datei, A–Z", id: "fileName", desc: false },
  { label: "Datei, Z–A", id: "fileName", desc: true },
  { label: "Status", id: "status", desc: false },
];

export function SerienbriefBatchPage() {
  const batch = useLoaderData({ from: "/app/serienbrief/$batchId" });
  const canWrite = use(me)?.role !== "reader";
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle(batch ? `Serienbrief ${batch.title}` : "Serienbrief nicht gefunden");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  const batchId = batch?.batchId;
  const target = batch?.target;
  const columns = useMemo(() => (batchId && target ? itemColumns(batchId, target) : undefined), [batchId, target]);

  useEffect(() => {
    if (!batch?.pending && !batch?.outdated) return;
    const timer = setTimeout(() => void router.invalidate(), 1000);
    return () => clearTimeout(timer);
  }, [batch, router]);

  if (!batch || !columns) {
    return (
      <main className={page}>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>
              <h1 ref={headingRef} tabIndex={-1} className="outline-none">
                Serienbrief nicht gefunden
              </h1>
            </EmptyTitle>
            <EmptyDescription>Diesen Serienbrief gibt es nicht, oder er gehört einem anderen Konto.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link to="/serienbrief" activeOptions={{ exact: true }} className={buttonVariants({ variant: "outline" })}>
              <ChevronLeft data-icon="inline-start" />
              Zu den Serienbriefen
            </Link>
          </EmptyContent>
        </Empty>
      </main>
    );
  }

  const retry = async () => {
    setRetrying(true);
    try {
      const response = await api.api.v1.batches[":batchId"].retry.$post({
        param: { batchId: batch.batchId },
        json: {},
      });
      if (response.status !== 202) {
        toast.add(errorToast("batchRetry", response.status));
        return;
      }
      const { retried } = await response.json();
      toast.add({
        type: retried > 0 ? "success" : "info",
        title: retried > 0 ? "Fehlgeschlagene werden wiederholt" : "Keine Wiederholung eingereiht",
        description: retried > 0 ? `${formatNumber(retried)} Empfänger sind wieder in der Warteschlange.` : undefined,
      });
      await router.invalidate();
      // WHY: the retry button disappears once nothing has failed
      if (retried > 0) headingRef.current?.focus();
    } catch {
      toast.add(errorToast("batchRetry"));
    } finally {
      setRetrying(false);
    }
  };

  const counts = [
    { label: "Fertig", value: batch.succeeded },
    { label: "Ausstehend", value: batch.pending },
    { label: "Fehlgeschlagen", value: batch.failed },
    { label: "Abgebrochen", value: batch.cancelled },
  ];

  return (
    <main className={`${page} flex flex-col gap-6`}>
      <Link
        to="/serienbrief"
        activeOptions={{ exact: true }}
        className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 w-fit" })}
      >
        <ChevronLeft data-icon="inline-start" />
        Alle Serienbriefe
      </Link>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
            Serienbrief {batch.title}
          </h1>
          <BatchStatusBadge batch={batch} />
        </div>
        <p className="text-muted-foreground">
          {formatNumber(batch.total)} Empfänger, {targetLabels[batch.target]}, gestartet{" "}
          <time dateTime={batch.createdAt} title={formatDateTime(batch.createdAt)}>
            {formatRelative(batch.createdAt)}
          </time>
        </p>
      </header>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <BatchProgress batch={batch} />
          <dl aria-live="polite" className="flex flex-wrap gap-x-8 gap-y-2">
            {counts.map(({ label, value }) => (
              <div key={label} className="flex items-baseline gap-2">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-mono text-lg font-semibold">{formatNumber(value)}</dd>
              </div>
            ))}
          </dl>
          {canWrite && batch.failed > 0 ? (
            <Button
              size="lg"
              className="w-fit"
              disabled={retrying}
              focusableWhenDisabled={retrying}
              onClick={() => void retry()}
            >
              {retrying ? <Spinner data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
              {retrying ? "Wird gestartet…" : "Fehlgeschlagene wiederholen"}
            </Button>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <DataTable
            label="Empfänger"
            columns={columns}
            data={batch.items}
            getRowId={(item) => item.id}
            unit={["Empfänger", "Empfängern"]}
            emptyText="Keine Empfänger."
            search={{
              placeholder: "Datei suchen",
              emptyText: "Keine Datei passt zur Suche.",
              text: (item) => item.fileName,
            }}
            initialSorting={itemSortOptions[0]}
            sortOptions={itemSortOptions}
            stacked
          />
        </CardContent>
      </Card>
    </main>
  );
}
