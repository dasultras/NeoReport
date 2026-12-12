import { extractEnvelope } from "@neoreport/shared/envelope";
import { defaultFormStateBehavior, isRecord, migratePayload, type Migration } from "@neoreport/shared/migrate";
import { createSchemaUtils, type RJSFSchema } from "@rjsf/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, ChevronLeft, ChevronRight, FileText, Info, Minus, X } from "lucide-react";
import { Suspense, use, useState } from "react";
import { handedOverPdf, PdfDropzone, PdfInput } from "@/components/pdf-input";
import { transformErrors, validator } from "@/components/rjsf";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { saveDocument } from "@/lib/documents";
import { formatNumber } from "@/lib/format";

type Imported = {
  kind: "ok";
  templateId: string;
  title: string;
  commitSha?: string;
  payload: Record<string, unknown>;
  manifest: unknown;
  migration: Migration;
  errorCount: number;
};

type Analysis = { kind: "no-envelope" } | { kind: "unknown-template"; templateId?: string } | Imported;

type CheckState = "ok" | "info" | "fail" | "skip";

const checkStyles: Record<CheckState, { className: string; Icon: typeof Check }> = {
  ok: { className: "bg-success/15 text-success", Icon: Check },
  info: { className: "bg-primary/10 text-primary", Icon: Info },
  fail: { className: "bg-destructive/10 text-destructive", Icon: X },
  skip: { className: "bg-secondary text-muted-foreground", Icon: Minus },
};

const envelopeFiles = [
  { file: "payload.json", term: "Eingaben", text: "Alles, was im Formular stand, als strukturierte Daten." },
  { file: "schema.json", term: "Schema", text: "Die Regeln der Eingabemaske zum Zeitpunkt der Erstellung." },
  { file: "manifest.json", term: "Manifest", text: "Welche Vorlage, welcher Commit, welche Typst-Version." },
];

async function analyzePdf(file: File): Promise<Analysis> {
  const envelope = await extractEnvelope(await file.arrayBuffer()).catch(() => undefined);
  if (!envelope) return { kind: "no-envelope" };
  const manifest = isRecord(envelope.manifest) ? envelope.manifest : {};
  const templateId = typeof manifest.templateId === "string" ? manifest.templateId : undefined;

  const templates = await api.api.v1.templates.$get();
  if (!templates.ok) throw new Error("Die Vorlagen konnten nicht geladen werden.");
  if (!templateId || !(await templates.json()).some((template) => template.id === templateId)) {
    return { kind: "unknown-template", templateId };
  }
  const response = await api.api.v1.templates[":templateId"].schema.$get({ param: { templateId } });
  if (!response.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
  const schema = (await response.json()) as RJSFSchema;

  const schemaUtils = createSchemaUtils(validator, schema, defaultFormStateBehavior);
  const { payload, migration } = migratePayload(schemaUtils, schema, envelope.payload);
  const filled = schemaUtils.getDefaultFormState(schema, payload);
  const formData = isRecord(filled) ? filled : {};
  return {
    kind: "ok",
    templateId,
    title: schema.title ?? templateId,
    commitSha: typeof manifest.commitSha === "string" ? manifest.commitSha : undefined,
    payload: formData,
    manifest: envelope.manifest,
    migration,
    errorCount: validator.validateFormData(formData, schema, undefined, (errors) => transformErrors(errors, schema))
      .errors.length,
  };
}

function checksOf(analysis: Analysis): { state: CheckState; title: string; detail: string }[] {
  const skipped = [
    { state: "skip", title: "Auf aktuelle Fassung übertragen", detail: "Übersprungen." },
    { state: "skip", title: "Eingaben prüfen", detail: "Übersprungen." },
  ] as const;
  if (analysis.kind === "no-envelope") {
    return [
      {
        state: "fail",
        title: "Keine eingebetteten Daten",
        detail: "payload.json, schema.json oder manifest.json fehlen im PDF.",
      },
      { state: "skip", title: "Vorlage erkennen", detail: "Übersprungen, ohne Manifest ist die Vorlage unbekannt." },
      ...skipped,
    ];
  }
  const found = {
    state: "ok",
    title: "Eingebettete Daten gefunden",
    detail: "payload.json, schema.json und manifest.json sind vorhanden.",
  } as const;
  if (analysis.kind === "unknown-template") {
    return [
      found,
      {
        state: "fail",
        title: "Vorlage unbekannt",
        detail: analysis.templateId
          ? `Die Vorlage „${analysis.templateId}“ gibt es im Vorlagen-Repository nicht (mehr).`
          : "Das Manifest nennt keine Vorlage.",
      },
      ...skipped,
    ];
  }
  const changes = analysis.migration.renamed.size + analysis.migration.removed.size;
  return [
    found,
    {
      state: "ok",
      title: "Vorlage erkannt",
      detail: analysis.commitSha
        ? `${analysis.title}, erstellt mit Commit ${analysis.commitSha.slice(0, 7)}.`
        : `${analysis.title}.`,
    },
    changes > 0
      ? {
          state: "info",
          title: "Auf aktuelle Fassung übertragen",
          detail: `${changes} ${changes === 1 ? "Feld hat" : "Felder haben"} sich seitdem geändert.`,
        }
      : {
          state: "ok",
          title: "Passt zur aktuellen Fassung",
          detail: "Die Eingaben lassen sich unverändert übernehmen.",
        },
    analysis.errorCount === 0
      ? { state: "ok", title: "Eingaben gültig", detail: "Alle Eingaben entsprechen dem Schema." }
      : {
          state: "info",
          title: "Eingaben unvollständig",
          detail: `${analysis.errorCount} ${analysis.errorCount === 1 ? "Angabe fehlt oder passt" : "Angaben fehlen oder passen"} nicht. Du ergänzt sie im Formular.`,
        },
  ];
}

function ChooseOtherPdf({ primary, onPdf }: { primary?: boolean; onPdf: (file: File) => void }) {
  return (
    <label
      className={cn(
        buttonVariants({ variant: primary ? "default" : "outline", size: "lg" }),
        "cursor-pointer has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
      )}
    >
      <PdfInput onPdf={onPdf} />
      Andere Datei wählen
    </label>
  );
}

function Changes({ migration }: { migration: Migration }) {
  if (migration.renamed.size + migration.removed.size === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Feld</TableHead>
              <TableHead>Änderung durch die aktuelle Fassung</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...migration.renamed].map(([path, { title, from }]) => (
              <TableRow key={path}>
                <TableHead scope="row" className="font-semibold text-foreground">
                  {title}
                </TableHead>
                <TableCell>
                  <span className="flex flex-col items-start gap-1">
                    <Badge variant="secondary">umbenannt</Badge>
                    <span className="text-xs text-muted-foreground">
                      war <span className="font-mono">{from}</span>
                    </span>
                  </span>
                </TableCell>
              </TableRow>
            ))}
            {[...migration.removed].map((path) => (
              <TableRow key={path}>
                <TableHead scope="row" className="font-mono font-normal text-foreground">
                  {path}
                </TableHead>
                <TableCell>
                  <Badge variant="warning">entfällt</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {migration.removed.size > 0 ? (
        <p className="text-sm text-muted-foreground">
          Entfallene Felder kennt die Vorlage nicht mehr, ihre Werte werden nicht übernommen.
        </p>
      ) : null}
    </div>
  );
}

function ImportResult({
  file,
  analysis: pending,
  onPdf,
}: {
  file: File;
  analysis: Promise<Analysis>;
  onPdf: (file: File) => void;
}) {
  const analysis = use(pending);
  const navigate = useNavigate();
  const found = analysis.kind !== "no-envelope";

  function openForm(imported: Imported) {
    const document = saveDocument({
      templateId: imported.templateId,
      title: imported.title,
      fileName: file.name,
      pdf: { url: URL.createObjectURL(file), size: file.size },
      payload: imported.payload,
      manifest: imported.manifest,
    });
    void navigate({
      to: "/vorlagen/$templateId",
      params: { templateId: imported.templateId },
      search: { dokument: document.id },
    });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="font-semibold">Prüfung</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col divide-y">
              {checksOf(analysis).map((check) => {
                const { className, Icon } = checkStyles[check.state];
                return (
                  <li key={check.title} className="flex items-start gap-3.5 py-3 first:pt-0 last:pb-0">
                    <span
                      aria-hidden="true"
                      className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", className)}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="flex flex-col gap-0.5 pt-0.5">
                      <span className={cn("font-semibold", check.state === "skip" && "text-muted-foreground")}>
                        {check.title}
                      </span>
                      <span className="text-sm text-muted-foreground">{check.detail}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>

        {analysis.kind === "ok" ? (
          <Card>
            <CardHeader>
              <CardTitle>
                <h2 className="font-semibold">Diese Eingaben werden übernommen</h2>
              </CardTitle>
              <CardDescription>
                Das ursprüngliche PDF bleibt unverändert. Beim Erzeugen entsteht ein neues PDF mit der aktuellen Fassung
                von „{analysis.title}“.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <Changes migration={analysis.migration} />
              <div className="flex flex-wrap gap-2">
                <Button size="lg" onClick={() => openForm(analysis)}>
                  Im Formular öffnen
                  <ChevronRight data-icon="inline-end" />
                </Button>
                <Link to="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
                  Abbrechen
                </Link>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="ring-destructive/30">
            <CardHeader>
              <CardTitle>
                <h2 className="text-lg font-bold tracking-tight">
                  {found ? "Die Vorlage gibt es nicht mehr" : "In diesem PDF stecken keine Eingabedaten"}
                </h2>
              </CardTitle>
              <CardDescription>
                {found
                  ? "Das PDF stammt aus einer Vorlage, die im Vorlagen-Repository fehlt, weil sie umbenannt oder entfernt wurde. Starte mit einer leeren Vorlage und übernimm die Angaben von Hand."
                  : "Das passiert, wenn ein PDF nicht mit NeoReport erstellt oder nachträglich verändert wurde, zum Beispiel durch Scannen oder erneutes Drucken als PDF. Nimm das unveränderte Original oder starte mit einer leeren Vorlage."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <ChooseOtherPdf primary onPdf={onPdf} />
              <Link to="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
                Leere Vorlage wählen
              </Link>
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="font-semibold">Was im PDF steckt</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="flex flex-col gap-3">
            {envelopeFiles.map((entry) => (
              <div
                key={entry.file}
                className={cn(
                  "flex flex-col gap-0.5 rounded-lg px-3 py-2.5",
                  found ? "bg-secondary" : "bg-destructive/5 ring-1 ring-destructive/20",
                )}
              >
                <dt className="flex items-baseline justify-between gap-2 font-semibold">
                  {entry.term}
                  <span className={cn("font-mono text-xs", found ? "text-primary" : "text-destructive line-through")}>
                    {entry.file}
                  </span>
                </dt>
                <dd className="text-sm text-muted-foreground">{entry.text}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}

function pick(file: File) {
  return { file, analysis: analyzePdf(file) };
}

export function ImportPage() {
  const [picked, setPicked] = useState(() => {
    const file = handedOverPdf();
    return file && pick(file);
  });
  const choose = (file: File) => setPicked(pick(file));

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <Link to="/" className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 self-start" })}>
        <ChevronLeft data-icon="inline-start" />
        Startseite
      </Link>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight">PDF weiterbearbeiten</h1>
        <p className="text-muted-foreground">
          Wir lesen die Daten aus, die beim Erzeugen ins PDF eingebettet wurden, und laden sie in die aktuelle Fassung
          der Vorlage.
        </p>
      </header>

      {picked ? (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
              >
                <FileText />
              </span>
              <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
                <span className="font-mono font-semibold break-all">{picked.file.name}</span>
                <span className="text-sm text-muted-foreground">
                  {formatNumber(Math.ceil(picked.file.size / 1024))} KB
                </span>
              </div>
              <ChooseOtherPdf onPdf={choose} />
            </CardContent>
          </Card>
          <Suspense
            fallback={
              <p className="flex items-center gap-2 text-muted-foreground">
                <Spinner />
                PDF wird geprüft…
              </p>
            }
          >
            <ImportResult file={picked.file} analysis={picked.analysis} onPdf={choose} />
          </Suspense>
        </>
      ) : (
        <div className="max-w-xl">
          <PdfDropzone onPdf={choose} />
        </div>
      )}
    </main>
  );
}
