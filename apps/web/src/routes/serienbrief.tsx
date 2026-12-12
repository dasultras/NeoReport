import { isRecord } from "@neoreport/shared/migrate";
import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronLeft, ClipboardPaste, Download, RotateCcw, Send } from "lucide-react";
import { type FormEvent, use, useEffect, useMemo, useState } from "react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { api, appBase, me } from "@/lib/api";
import { formatNumber, formatRelative } from "@/lib/format";

type Batch = {
  batchId: string;
  templateId: string;
  target: "download" | "create";
  total: number;
  pending: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  createdAt: string;
};
type Target = Batch["target"];
type Detail = { index: number; property?: string; message?: string };
type Item = {
  id: string;
  fileName: string;
  status: "pending" | "succeeded" | "failed" | "cancelled";
  error: string | null;
  dmsObjectId: string | null;
  pdfAvailable: boolean;
};

function BatchStatusBadge({ batch }: { batch: Pick<Batch, "pending" | "failed" | "cancelled"> }) {
  if (batch.pending > 0) return <Badge variant="secondary">Läuft</Badge>;
  if (batch.failed > 0) return <Badge variant="destructive">{formatNumber(batch.failed)} fehlgeschlagen</Badge>;
  if (batch.cancelled > 0) return <Badge variant="secondary">{formatNumber(batch.cancelled)} abgebrochen</Badge>;
  return <Badge variant="success">Fertig</Badge>;
}

function BatchProgress({ batch, label }: { batch: Batch; label: string }) {
  const done = batch.total - batch.pending;
  return (
    <Progress value={done} max={batch.total} aria-label={label} className="min-w-32 gap-1.5">
      <span className="font-mono text-xs">
        {formatNumber(done)} von {formatNumber(batch.total)}
      </span>
    </Progress>
  );
}

const targetLabels: Record<Target, string> = { download: "PDF-Dateien", create: "DMS" };

const helper = createColumnHelper<DataTableFeatures, Batch>();
const batchColumns = helper.columns([
  helper.accessor("createdAt", {
    header: "Gestartet",
    cell: ({ row, getValue }) => (
      <Link
        to="/serienbrief/$batchId"
        params={{ batchId: row.original.batchId }}
        className="flex flex-col gap-0.5 rounded-md hover:text-primary"
      >
        <time dateTime={getValue()} className="font-semibold underline-offset-4 hover:underline">
          {formatRelative(getValue())}
        </time>
        <span className="font-mono text-xs text-muted-foreground">{row.original.batchId.slice(0, 8)}</span>
      </Link>
    ),
  }),
  helper.accessor("templateId", {
    header: "Vorlage",
    cell: ({ getValue }) => <span className="font-mono">{getValue()}</span>,
  }),
  helper.accessor((batch) => targetLabels[batch.target], { id: "ziel", header: "Ziel" }),
  helper.display({
    id: "fortschritt",
    header: "Fortschritt",
    cell: ({ row }) => <BatchProgress batch={row.original} label={`Fortschritt ${row.original.batchId}`} />,
  }),
  helper.display({ id: "status", header: "Status", cell: ({ row }) => <BatchStatusBadge batch={row.original} /> }),
]);

function parseRecipients(text: string): Record<string, unknown>[] | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.length > 0 && value.every(isRecord) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function SerienbriefPage() {
  const { templates, dms, batches } = useLoaderData({ from: "/app/serienbrief" });
  const canWrite = use(me)?.role !== "reader";
  const navigate = useNavigate();
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [target, setTarget] = useState<Target>("download");
  const [recipients, setRecipients] = useState("");
  const [invalidJson, setInvalidJson] = useState(false);
  const [details, setDetails] = useState<Detail[]>([]);
  const [submitting, setSubmitting] = useState(false);

  async function insertExample() {
    const response = await fetch(`${appBase}api/v1/repo/templates/${encodeURIComponent(templateId)}/example.json`);
    if (!response.ok) {
      toast.add({ type: "error", title: "Diese Vorlage hat keine Beispieldaten." });
      return;
    }
    const example: unknown = await response.json();
    setRecipients(JSON.stringify([example, example], null, 2));
    setInvalidJson(false);
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    setRecipients(await file.text());
    setInvalidJson(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canWrite) return;
    const payloads = parseRecipients(recipients);
    setInvalidJson(!payloads);
    setDetails([]);
    if (!payloads) return;
    setSubmitting(true);
    try {
      const response = await api.api.v1.batches.$post({
        json: { templateId, target, items: payloads.map((payload) => ({ payload })) },
      });
      if (response.status === 422) {
        setDetails((await response.json()).details);
        setSubmitting(false);
        return;
      }
      if (response.status !== 202) throw new Error(`Die API antwortet mit ${response.status}.`);
      const batch = await response.json();
      toast.add({
        type: "success",
        title: "Serienbrief gestartet",
        description: `${formatNumber(batch.total)} Empfänger werden im Hintergrund verarbeitet.`,
      });
      await navigate({ to: "/serienbrief/$batchId", params: { batchId: batch.batchId } });
    } catch (error) {
      setSubmitting(false);
      toast.add({
        type: "error",
        title: "Der Serienbrief konnte nicht gestartet werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
    }
  }

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight">Serienbrief</h1>
        <p className="text-muted-foreground">
          Eine Vorlage, viele Empfänger: Jeder Eintrag wird einzeln geprüft, im Hintergrund erzeugt und bei Fehlern
          automatisch wiederholt.
        </p>
      </header>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Neuen Serienbrief starten</h2>
          </CardTitle>
          <CardDescription>
            {canWrite ? "Bis zu 200 Empfänger pro Serienbrief." : "Mitglieder und Admins können Serienbriefe starten."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void submit(event)}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="serienbrief-vorlage">Vorlage</FieldLabel>
                <NativeSelect
                  id="serienbrief-vorlage"
                  value={templateId}
                  onChange={(event) => setTemplateId(event.target.value)}
                  className="w-full max-w-sm"
                >
                  {templates.map((template) => (
                    <NativeSelectOption key={template.id} value={template.id}>
                      {template.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">Ergebnis</FieldLegend>
                <RadioGroup
                  value={target}
                  onValueChange={(value) => setTarget(value === "create" ? "create" : "download")}
                >
                  <FieldLabel htmlFor="ziel-download">
                    <Field orientation="horizontal">
                      <RadioGroupItem id="ziel-download" value="download" />
                      <FieldContent>
                        <FieldTitle>Als PDF-Dateien erzeugen</FieldTitle>
                        <FieldDescription>Jedes PDF lässt sich danach einzeln herunterladen.</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                  {dms.adapter === "paperless" ? (
                    <FieldLabel htmlFor="ziel-dms">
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
              <Field data-invalid={invalidJson || undefined}>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <FieldLabel htmlFor="serienbrief-empfaenger">Empfänger als JSON-Array</FieldLabel>
                  <Button type="button" variant="outline" size="sm" onClick={() => void insertExample()}>
                    <ClipboardPaste data-icon="inline-start" />
                    Beispieldaten einfügen
                  </Button>
                </div>
                <Textarea
                  id="serienbrief-empfaenger"
                  value={recipients}
                  onChange={(event) => setRecipients(event.target.value)}
                  aria-invalid={invalidJson || undefined}
                  aria-describedby={invalidJson ? "serienbrief-empfaenger-fehler" : "serienbrief-empfaenger-hilfe"}
                  spellCheck={false}
                  placeholder='[{ "kunde": { … } }, { "kunde": { … } }]'
                  className="max-h-96 min-h-40 font-mono text-sm"
                />
                {invalidJson ? (
                  <FieldError id="serienbrief-empfaenger-fehler">
                    Gib ein JSON-Array mit mindestens einem Objekt pro Empfänger an.
                  </FieldError>
                ) : (
                  <FieldDescription id="serienbrief-empfaenger-hilfe">
                    Ein Objekt pro Empfänger, aufgebaut wie die Eingaben im Formular.
                  </FieldDescription>
                )}
              </Field>
              <Field>
                <FieldLabel htmlFor="serienbrief-datei">Oder JSON-Datei laden</FieldLabel>
                <Input
                  id="serienbrief-datei"
                  type="file"
                  accept=".json,application/json"
                  className="max-w-sm"
                  onChange={(event) => void loadFile(event.target.files?.[0])}
                />
              </Field>
              {details.length > 0 ? (
                <Alert variant="destructive">
                  <AlertTitle>Nicht alle Empfänger passen zur Vorlage</AlertTitle>
                  <AlertDescription>
                    <ul className="flex flex-col gap-1">
                      {details.slice(0, 10).map((detail) => (
                        <li key={`${detail.index}${detail.property}${detail.message}`}>
                          Empfänger {detail.index + 1}: <span className="font-mono">{detail.property}</span>{" "}
                          {detail.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              <div>
                <Button type="submit" size="lg" disabled={!canWrite || submitting || !templateId}>
                  {submitting ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />}
                  {submitting ? "Wird gestartet…" : "Serienbrief starten"}
                </Button>
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <section aria-labelledby="serienbriefe" className="flex flex-col gap-3">
        <h2 id="serienbriefe" className="text-lg font-bold tracking-tight">
          Deine Serienbriefe
        </h2>
        <Card>
          <CardContent>
            <DataTable
              label="Deine Serienbriefe"
              columns={batchColumns}
              data={batches}
              getRowId={(batch) => batch.batchId}
              unit={["Serienbrief", "Serienbriefen"]}
              emptyText="Noch keine Serienbriefe."
            />
          </CardContent>
        </Card>
      </section>
    </main>
  );
}

const itemStatuses = {
  pending: { label: "Ausstehend", variant: "secondary" },
  retrying: { label: "Wird wiederholt", variant: "warning" },
  succeeded: { label: "Fertig", variant: "success" },
  failed: { label: "Fehlgeschlagen", variant: "destructive" },
  cancelled: { label: "Abgebrochen", variant: "secondary" },
} as const;

function itemStatus(item: Item) {
  return item.status === "pending" && item.error ? itemStatuses.retrying : itemStatuses[item.status];
}

const itemHelper = createColumnHelper<DataTableFeatures, Item>();

function itemColumns(batchId: string, target: Target) {
  return itemHelper.columns([
    itemHelper.accessor("fileName", {
      header: "Datei",
      cell: ({ getValue }) => <span className="font-mono">{getValue()}</span>,
    }),
    itemHelper.accessor((item) => itemStatus(item).label, {
      id: "status",
      header: "Status",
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
            <span>
              DMS-Objekt <span className="font-mono">{item.dmsObjectId}</span>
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

export function SerienbriefBatchPage() {
  const batch = useLoaderData({ from: "/app/serienbrief/$batchId" });
  const canWrite = use(me)?.role !== "reader";
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const batchId = batch?.batchId;
  const target = batch?.target;
  const columns = useMemo(() => (batchId && target ? itemColumns(batchId, target) : undefined), [batchId, target]);

  useEffect(() => {
    if (!batch?.pending) return;
    const timer = setTimeout(() => void router.invalidate(), 1000);
    return () => clearTimeout(timer);
  }, [batch, router]);

  if (!batch || !columns) {
    return (
      <main className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-6">
        <h1 className="text-3xl font-bold tracking-tight">Serienbrief nicht gefunden</h1>
        <Link to="/serienbrief" className={buttonVariants({ variant: "outline", className: "w-fit" })}>
          <ChevronLeft data-icon="inline-start" />
          Zu den Serienbriefen
        </Link>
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
      if (response.status !== 202) throw new Error(`Die API antwortet mit ${response.status}.`);
      const { retried } = await response.json();
      toast.add({
        type: retried > 0 ? "success" : "info",
        title: retried > 0 ? "Fehlgeschlagene werden wiederholt" : "Keine Wiederholung eingereiht",
        description: retried > 0 ? `${formatNumber(retried)} Empfänger sind wieder in der Warteschlange.` : undefined,
      });
      await router.invalidate();
    } catch (error) {
      toast.add({
        type: "error",
        title: "Die Wiederholung konnte nicht gestartet werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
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
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <header className="flex flex-col gap-3">
        <Link
          to="/serienbrief"
          className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2.5 w-fit" })}
        >
          <ChevronLeft data-icon="inline-start" />
          Alle Serienbriefe
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight">
            Serienbrief <span className="font-mono text-2xl">{batch.templateId}</span>
          </h1>
          <BatchStatusBadge batch={batch} />
        </div>
        <p className="text-muted-foreground">
          {formatNumber(batch.total)} Empfänger, {targetLabels[batch.target]}, gestartet{" "}
          <time dateTime={batch.createdAt}>{formatRelative(batch.createdAt)}</time>.
        </p>
      </header>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <BatchProgress batch={batch} label="Fortschritt" />
          <dl aria-live="polite" className="flex flex-wrap gap-x-8 gap-y-2">
            {counts.map(({ label, value }) => (
              <div key={label} className="flex items-baseline gap-2">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-mono text-lg font-semibold">{formatNumber(value)}</dd>
              </div>
            ))}
          </dl>
          {canWrite && batch.failed > 0 ? (
            <Button size="lg" className="w-fit" disabled={retrying} onClick={() => void retry()}>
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
            pageSize={25}
            unit={["Empfänger", "Empfängern"]}
            emptyText="Keine Empfänger."
          />
        </CardContent>
      </Card>
    </main>
  );
}
