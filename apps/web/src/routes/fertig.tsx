import { Link, useParams } from "@tanstack/react-router";
import { Archive, Check, CircleCheck, Download, ExternalLink, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { formatCurrency, formatDate } from "@/lib/format";
import { findAkte, findTemplate, type Akte } from "@/mock/data";
import { fileDocument, findDocument, type FilingMode, type MockDocument } from "@/mock/store";

const envelope = [
  { file: "payload.json", text: "Deine Eingaben als strukturierte Daten" },
  { file: "schema.json", text: "Regeln der Eingabemaske, Version 4" },
  { file: "manifest.json", text: "Vorlage, Version und Commit" },
];

function FilingSection({ doc, akte }: { doc: MockDocument; akte: Akte }) {
  const [mode, setMode] = useState<FilingMode>("neu");
  const [filing, setFiling] = useState(false);
  const [filedAs, setFiledAs] = useState<string>();
  const { antragsteller, entscheidung } = doc.data;
  const indexFields = [
    { label: "Dokumentart", value: findTemplate(doc.templateId)?.name },
    { label: "Aktenzeichen", value: antragsteller?.aktenzeichen, mono: true },
    { label: "Antragsteller", value: antragsteller?.name },
    { label: "Bescheiddatum", value: formatDate(doc.createdAt), mono: true },
    {
      label: "Gebühr",
      value: typeof entscheidung?.gebuehr === "number" ? formatCurrency(entscheidung.gebuehr) : undefined,
      mono: true,
    },
  ];

  async function file() {
    setFiling(true);
    try {
      setFiledAs(await fileDocument(mode));
    } catch (error) {
      toast.add({
        type: "error",
        title: "Ablage in d.velop fehlgeschlagen",
        description: `${error instanceof Error ? error.message : ""} Versuch es gleich noch einmal.`,
      });
    } finally {
      setFiling(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">In d.velop ablegen</h2>
        </CardTitle>
        <CardDescription>
          Gestartet aus der Akte <strong className="text-foreground">{akte.title}</strong>. Die Indexfelder füllen sich
          aus deinen Eingaben, gespeichert wird mit deinen d.velop-Rechten.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <FieldSet>
          <FieldLegend variant="label">Ablegen als</FieldLegend>
          <RadioGroup
            className="grid sm:grid-cols-2"
            value={mode}
            onValueChange={(value) => {
              setMode(value === "version" ? "version" : "neu");
              setFiledAs(undefined);
            }}
          >
            <FieldLabel htmlFor="ablage-neu">
              <Field orientation="horizontal">
                <RadioGroupItem id="ablage-neu" value="neu" />
                <FieldContent>
                  <FieldTitle>Neues Dokument in der Akte</FieldTitle>
                  <FieldDescription>Das PDF liegt danach als eigenes Dokument in {akte.title}.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="ablage-version">
              <Field orientation="horizontal">
                <RadioGroupItem id="ablage-version" value="version" />
                <FieldContent>
                  <FieldTitle>Neue Version eines Dokuments</FieldTitle>
                  <FieldDescription>
                    Ersetzt den Entwurf <span className="font-mono">{akte.draftDocumentId}</span>, die alte Version
                    bleibt erhalten.
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </RadioGroup>
        </FieldSet>
        <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-2/5">Indexfeld in d.velop</TableHead>
                <TableHead>Wert</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {indexFields.map((field) => (
                <TableRow key={field.label}>
                  <TableHead scope="row" className="font-semibold text-foreground">
                    {field.label}
                  </TableHead>
                  <TableCell className={field.mono ? "font-mono" : undefined}>{field.value ?? "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {filedAs ? (
          <Alert>
            <CircleCheck className="text-success" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-foreground">
              <span role="status">
                {mode === "neu"
                  ? `Abgelegt in ${akte.title} als Dokument ${filedAs}.`
                  : `Als Version 2 von ${filedAs} abgelegt. Version 1 bleibt erhalten.`}
              </span>
              <Link
                to="/mock/akte/$akteId"
                params={{ akteId: akte.id }}
                className={buttonVariants({ variant: "link", className: "px-0" })}
              >
                In d.velop öffnen
                <ExternalLink data-icon="inline-end" />
              </Link>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="lg" disabled={filing} onClick={file}>
              {filing ? <Spinner data-icon="inline-start" /> : <Archive data-icon="inline-start" />}
              {filing ? "Wird abgelegt…" : mode === "neu" ? "In Akte ablegen" : "Als neue Version ablegen"}
            </Button>
            <span className="text-sm text-muted-foreground">
              Das PDF geht unverändert nach d.velop, inklusive deiner Eingaben.
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function FertigPage() {
  const { documentId } = useParams({ from: "/mock/fertig/$documentId" });
  const doc = findDocument(documentId);

  if (!doc) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Dokument nicht gefunden</EmptyTitle>
            <EmptyDescription>
              Erzeugte Dokumente hält der Mock nur bis zum Neuladen. Erzeuge es noch einmal über das Formular.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link to="/mock" className={buttonVariants({ variant: "outline" })}>
              Zur Startseite
            </Link>
          </EmptyContent>
        </Empty>
      </main>
    );
  }

  const template = findTemplate(doc.templateId);
  const akte = findAkte(doc.akteId);
  const { antragsteller } = doc.data;
  const manifest = JSON.stringify(
    {
      templateId: doc.templateId,
      commits: { vorlagen: "a3f9c12", "corp-design": "v3.2.0" },
      typst: "0.14.2",
    },
    null,
    2,
  );

  return (
    <main className="mx-auto grid max-w-7xl items-start gap-8 px-6 py-9 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-6">
        <header className="flex items-center gap-4">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:fade-in"
          >
            <Check className="size-7" />
          </span>
          <div className="flex flex-col gap-1">
            <h1 className="text-3xl font-bold tracking-tight">PDF erzeugt</h1>
            <p className="text-muted-foreground">
              {template?.name} für {antragsteller?.name ?? "–"}, Aktenzeichen{" "}
              <span className="font-mono">{antragsteller?.aktenzeichen ?? "–"}</span>
            </p>
          </div>
        </header>

        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-x-5 gap-y-4">
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
              <span className="font-mono font-semibold break-all">{doc.fileName}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span>{doc.pages} Seiten</span>
                <span>{doc.sizeKb} KB</span>
                <Badge variant="success">PDF/A-3b, archivfähig</Badge>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  toast.add({
                    type: "info",
                    title: "Im Mock gibt es noch kein echtes PDF.",
                    description: "Der Download kommt mit der Anbindung an die Render-API.",
                  })
                }
              >
                <Download data-icon="inline-start" />
                Herunterladen
              </Button>
              <Link
                to="/mock/vorlagen/$templateId"
                params={{ templateId: doc.templateId }}
                search={{ dokument: doc.id, akte: doc.akteId }}
                className={buttonVariants({ variant: "outline" })}
              >
                <Pencil data-icon="inline-start" />
                Eingaben ändern
              </Link>
            </div>
          </CardContent>
        </Card>

        {akte ? <FilingSection doc={doc} akte={akte} /> : null}

        <div className="flex flex-wrap gap-2">
          {akte ? (
            <Link
              to="/mock/akte/$akteId"
              params={{ akteId: akte.id }}
              className={buttonVariants({ variant: "outline" })}
            >
              <Plus data-icon="inline-start" />
              Weiteres Dokument für diese Akte
            </Link>
          ) : null}
          <Link to="/mock" className={buttonVariants({ variant: "ghost" })}>
            Zur Startseite
          </Link>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="font-semibold">Im PDF steckt mehr als Text</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ul className="flex flex-col gap-2">
            {envelope.map((entry) => (
              <li key={entry.file} className="flex flex-col gap-0.5 rounded-lg bg-secondary px-3 py-2.5">
                <span className="font-mono text-sm font-semibold text-primary">{entry.file}</span>
                <span className="text-sm text-muted-foreground">{entry.text}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Lege das PDF später wieder auf der Startseite ab. Es öffnet sich mit allen Eingaben im Formular, ohne
            Abtippen und ohne Texterkennung.
          </p>
          <pre className="overflow-x-auto rounded-lg bg-secondary p-3.5 font-mono text-xs leading-relaxed">
            {manifest}
          </pre>
        </CardContent>
      </Card>
    </main>
  );
}
