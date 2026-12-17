import { extractEnvelope } from "@neoreport/shared/envelope";
import { defaultFormStateBehavior, isRecord, migratePayload, type Migration } from "@neoreport/shared/migrate";
import { createSchemaUtils, type RJSFSchema } from "@rjsf/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, ChevronLeft, ChevronRight, FileText, Info, Minus, X } from "lucide-react";
import { Suspense, use, useEffect, useRef, useState } from "react";
import { EnvelopeCard } from "@/components/envelope-card";
import { handedOverPdf, PdfDropzone, PdfInput } from "@/components/pdf-input";
import { page, resultGrid } from "@/components/route-fallbacks";
import { transformErrors, validator } from "@/components/rjsf";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import { saveDocument } from "@/lib/documents";
import { formatFileSize } from "@/lib/format";

type Imported = {
  kind: "ok";
  templateRepoId: string;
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
  info: { className: "bg-secondary text-foreground", Icon: Info },
  fail: { className: "bg-destructive/10 text-destructive", Icon: X },
  skip: { className: "bg-secondary text-muted-foreground", Icon: Minus },
};

async function analyzePdf(file: File): Promise<Analysis> {
  const envelope = await extractEnvelope(await file.arrayBuffer()).catch(() => undefined);
  if (!envelope) return { kind: "no-envelope" };
  const manifest = isRecord(envelope.manifest) ? envelope.manifest : {};
  const templateRepoId = typeof manifest.templateRepoId === "string" ? manifest.templateRepoId : undefined;
  const templateId = typeof manifest.templateId === "string" ? manifest.templateId : undefined;

  const templates = await api.api.v1.templates.$get({ query: {} });
  if (!templates.ok) throw new Error("Die Vorlagen konnten nicht geladen werden.");
  if (
    !templateRepoId ||
    !templateId ||
    !(await templates.json()).some(
      (template) => template.templateRepoId === templateRepoId && template.id === templateId,
    )
  ) {
    return { kind: "unknown-template", templateId };
  }
  const response = await api.api.v1.templates[":templateRepoId"][":templateId"].schema.$get({
    param: { templateRepoId, templateId },
  });
  if (!response.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
  const schema = (await response.json()) as RJSFSchema;

  const schemaUtils = createSchemaUtils(validator, schema, defaultFormStateBehavior);
  const { payload, migration } = migratePayload(schemaUtils, schema, envelope.payload);
  const filled = schemaUtils.getDefaultFormState(schema, payload);
  const formData = isRecord(filled) ? filled : {};
  return {
    kind: "ok",
    templateRepoId,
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
        "cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid",
      )}
    >
      <PdfInput onPdf={onPdf} />
      Andere Datei wählen
    </label>
  );
}

const changeLabel = "Änderung durch die aktuelle Fassung";
const cell = "px-2 py-2.5 align-top whitespace-normal";
const rowHead = `${cell} text-sm text-foreground`;

function Changes({ migration }: { migration: Migration }) {
  if (migration.renamed.size + migration.removed.size === 0) return null;
  return (
    <>
      <Table stacked aria-label="Änderungen">
        <TableHeader>
          <TableRow>
            <TableHead>Feld</TableHead>
            <TableHead>{changeLabel}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...migration.renamed].map(([path, { title, from }]) => (
            <TableRow key={path}>
              <TableHead scope="row" data-label="Feld" className={cn(rowHead, "font-semibold")}>
                {title}
              </TableHead>
              <TableCell data-label={changeLabel} className={cell}>
                <span className="flex flex-col items-start gap-1">
                  <Badge variant="secondary">umbenannt</Badge>
                  <span className="text-xs text-muted-foreground">
                    war <span className="font-mono break-all">{from}</span>
                  </span>
                </span>
              </TableCell>
            </TableRow>
          ))}
          {[...migration.removed].map((path) => (
            <TableRow key={path}>
              <TableHead scope="row" data-label="Feld" className={cn(rowHead, "font-normal")}>
                <span className="font-mono break-all">{path}</span>
              </TableHead>
              <TableCell data-label={changeLabel} className={cell}>
                <Badge variant="warning">entfällt</Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {migration.removed.size > 0 ? (
        <p className="text-sm text-muted-foreground">
          Entfallene Felder kennt die Vorlage nicht mehr, ihre Werte werden nicht übernommen.
        </p>
      ) : null}
    </>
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
      templateRepoId: imported.templateRepoId,
      templateId: imported.templateId,
      title: imported.title,
      fileName: file.name,
      pdf: { url: URL.createObjectURL(file), size: file.size },
      payload: imported.payload,
      manifest: imported.manifest,
    });
    void navigate({
      to: "/vorlagen/$templateRepoId/$templateId",
      params: { templateRepoId: imported.templateRepoId, templateId: imported.templateId },
      search: { dokument: document.id },
    });
  }

  return (
    <div className={resultGrid}>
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
                  <li key={check.title} className="flex items-start gap-3 py-3 first:pt-0">
                    <span
                      aria-hidden="true"
                      className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", className)}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="flex flex-col gap-1">
                      <span className={cn("font-bold", check.state === "skip" && "text-muted-foreground")}>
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
            <CardContent className="flex flex-col gap-4">
              <Changes migration={analysis.migration} />
              <div className="flex flex-wrap gap-2 max-md:*:grow">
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
                <h2>{found ? "Die Vorlage gibt es nicht mehr" : "In diesem PDF stecken keine Eingabedaten"}</h2>
              </CardTitle>
              <CardDescription>
                {found
                  ? "Das PDF stammt aus einer Vorlage, die im Vorlagen-Repository fehlt, weil sie umbenannt oder entfernt wurde. Starte mit einer leeren Vorlage und übernimm die Angaben von Hand."
                  : "Das passiert, wenn ein PDF nicht mit NeoReport erstellt oder nachträglich verändert wurde, zum Beispiel durch Scannen oder erneutes Drucken als PDF. Nimm das unveränderte Original oder starte mit einer leeren Vorlage."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2 max-md:*:grow">
              <ChooseOtherPdf primary onPdf={onPdf} />
              <Link to="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
                Leere Vorlage wählen
              </Link>
            </CardContent>
          </Card>
        )}
      </div>

      <EnvelopeCard failed={!found} />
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
  useDocumentTitle("PDF weiterbearbeiten");
  const headingRef = useRef<HTMLHeadingElement>(null);
  // WHY: the dropzone or start page that held focus is gone, it would fall back to body
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  function choose(file: File) {
    setPicked(pick(file));
    // WHY: suspending hides the result card whose button triggered the choice
    headingRef.current?.focus();
  }

  return (
    <main className={`${page} flex flex-col gap-6`}>
      <Link
        to="/"
        className={buttonVariants({
          variant: "ghost",
          size: "sm",
          className: "-ml-2 self-start text-muted-foreground",
        })}
      >
        <ChevronLeft data-icon="inline-start" />
        Startseite
      </Link>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          PDF weiterbearbeiten
        </h1>
        <p className="text-muted-foreground">
          Wir lesen die Daten aus, die beim Erzeugen ins PDF eingebettet wurden, und laden sie in die aktuelle Fassung
          der Vorlage.
        </p>
      </header>

      {picked ? (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-4">
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground"
              >
                <FileText className="size-5" />
              </span>
              <div className="flex min-w-0 grow basis-[200px] flex-col gap-1">
                <span className="font-mono font-semibold break-all">{picked.file.name}</span>
                <span className="text-sm text-muted-foreground">{formatFileSize(picked.file.size)}</span>
              </div>
              <ChooseOtherPdf onPdf={choose} />
            </CardContent>
          </Card>
          <Suspense
            fallback={
              <div aria-busy="true" className={resultGrid}>
                <Card>
                  <CardContent className="flex flex-col gap-4">
                    <p role="status" className="flex items-center gap-2 text-muted-foreground">
                      <Spinner />
                      PDF wird geprüft…
                    </p>
                    {Array.from({ length: 4 }, (_, index) => (
                      <div key={index} className="flex items-center gap-3">
                        <Skeleton className="size-7 shrink-0 rounded-full" />
                        <div className="flex grow flex-col gap-1.5">
                          <Skeleton className="h-4 w-2/5" />
                          <Skeleton className="h-3.5 w-[70%]" />
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
                <Skeleton className="h-55 rounded-lg" />
              </div>
            }
          >
            <ImportResult file={picked.file} analysis={picked.analysis} onPdf={choose} />
          </Suspense>
        </>
      ) : (
        <div className="max-w-xl">
          <PdfDropzone
            title="PDF auswählen"
            description="Ein PDF, das mit NeoReport erstellt wurde. Vorlage und alle Eingaben werden wiederhergestellt."
            buttonSize="lg"
            onPdf={choose}
          />
        </div>
      )}
    </main>
  );
}
