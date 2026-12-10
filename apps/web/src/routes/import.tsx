import { Link, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, ChevronLeft, ChevronRight, FileText, Info, Minus, X } from "lucide-react";
import { PdfInput, useOpenPdf } from "@/components/pdf-input";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { templates } from "@/mock/data";

type CheckState = "ok" | "info" | "fail" | "skip";

const checkStyles: Record<CheckState, { className: string; Icon: typeof Check }> = {
  ok: { className: "bg-success/15 text-success", Icon: Check },
  info: { className: "bg-primary/10 text-primary", Icon: Info },
  fail: { className: "bg-destructive/10 text-destructive", Icon: X },
  skip: { className: "bg-secondary text-muted-foreground", Icon: Minus },
};

const takeover = [
  { field: "Antragsteller", value: "Derya Yilmaz" },
  { field: "Vorhaben", value: "Anbau eines Wintergartens" },
  { field: "Flurstück", value: "88/2", mono: true, change: "renamed" as const },
  { field: "Stellplätze", value: undefined, change: "added" as const },
  { field: "Gebühr", value: "480,00 €", mono: true },
];

function ChooseOtherPdf({ primary }: { primary?: boolean }) {
  const openPdf = useOpenPdf();
  return (
    <label
      className={cn(
        buttonVariants({ variant: primary ? "default" : "outline", size: "lg" }),
        "cursor-pointer has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
      )}
    >
      <PdfInput onFile={openPdf} />
      Andere Datei wählen
    </label>
  );
}

export function ImportPage() {
  const { datei = "Baugenehmigung_63-BV-2025-0981.pdf" } = useSearch({ from: "/mock/import" });
  const template = templates.find((entry) => datei.toLowerCase().startsWith(entry.id));
  // WHY: the mock has no PDF parser; a name containing "scan" stands in for a PDF without embedded data
  const found = template !== undefined && !/scan/i.test(datei);

  const checks: { state: CheckState; title: string; detail: string }[] = found
    ? [
        {
          state: "ok",
          title: "Eingebettete Daten gefunden",
          detail: "payload.json, schema.json und manifest.json sind vorhanden.",
        },
        {
          state: "ok",
          title: "Vorlage erkannt",
          detail: `${template.name}, erstellt mit Version 2.4 (Commit 7be21d0).`,
        },
        { state: "ok", title: "Eingaben gültig", detail: "13 von 13 Feldern entsprechen dem Schema." },
        {
          state: "info",
          title: `Auf Version ${template.version} übertragen`,
          detail: "Ein Feld wurde umbenannt, eins ist neu und optional. Deine Inhalte bleiben gleich.",
        },
      ]
    : [
        {
          state: "fail",
          title: "Keine eingebetteten Daten",
          detail: "Weder payload.json noch manifest.json sind im PDF enthalten.",
        },
        { state: "skip", title: "Vorlage erkennen", detail: "Übersprungen, ohne Manifest ist die Vorlage unbekannt." },
        { state: "skip", title: "Eingaben prüfen", detail: "Übersprungen." },
        { state: "skip", title: "Auf aktuelle Version übertragen", detail: "Übersprungen." },
      ];

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <Link to="/mock" className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 self-start" })}>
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

      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
          >
            <FileText />
          </span>
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
            <span className="font-mono font-semibold break-all">{datei}</span>
            <span className="text-sm text-muted-foreground">
              {found ? "2 Seiten, PDF/A-3b" : "1 Seite, ohne eingebettete Daten"}
            </span>
          </div>
          <ChooseOtherPdf />
        </CardContent>
      </Card>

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
                {checks.map((check) => {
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

          {found ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="font-semibold">Diese Eingaben werden übernommen</h2>
                </CardTitle>
                <CardDescription>
                  Das ursprüngliche PDF bleibt unverändert im Archiv. Beim Erzeugen entsteht ein neues PDF mit Version{" "}
                  {template.version}.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                {template.id === "baugenehmigung" ? (
                  <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Feld</TableHead>
                          <TableHead>Wert</TableHead>
                          <TableHead>Änderung durch Version {template.version}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {takeover.map((row) => (
                          <TableRow key={row.field}>
                            <TableHead scope="row" className="font-semibold text-foreground">
                              {row.field}
                            </TableHead>
                            <TableCell className={cn(row.mono && "font-mono", !row.value && "text-muted-foreground")}>
                              {row.value ?? "leer"}
                            </TableCell>
                            <TableCell>
                              {row.change === "renamed" ? (
                                <span className="flex flex-col items-start gap-1">
                                  <Badge variant="secondary">umbenannt</Badge>
                                  <span className="text-xs text-muted-foreground">
                                    war <span className="font-mono">flurstueck_nr</span>
                                  </span>
                                </span>
                              ) : row.change === "added" ? (
                                <Badge variant="warning">neues Feld, optional</Badge>
                              ) : (
                                <span className="text-muted-foreground">keine</span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    Die Feldübersicht ist im Mock nur für die Baugenehmigung ausgearbeitet.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/mock/vorlagen/$templateId"
                    params={{ templateId: template.id }}
                    search={{ import: datei }}
                    className={buttonVariants({ size: "lg" })}
                  >
                    Im Formular öffnen
                    <ChevronRight data-icon="inline-end" />
                  </Link>
                  <Link to="/mock" className={buttonVariants({ variant: "outline", size: "lg" })}>
                    Abbrechen
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="ring-destructive/30">
              <CardHeader>
                <CardTitle>
                  <h2 className="text-lg font-bold tracking-tight">In diesem PDF stecken keine Eingabedaten</h2>
                </CardTitle>
                <CardDescription>
                  Das passiert, wenn ein PDF nicht mit NeoReport erstellt oder nachträglich verändert wurde, zum
                  Beispiel durch Scannen oder erneutes Drucken als PDF.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  <li>Öffne das Original aus der d.velop-Akte, dort liegt die unveränderte Fassung.</li>
                  <li>Oder starte mit einer leeren Vorlage und übernimm die Angaben von Hand.</li>
                </ul>
                <div className="flex flex-wrap gap-2">
                  <ChooseOtherPdf primary />
                  <Link to="/mock" className={buttonVariants({ variant: "outline", size: "lg" })}>
                    Leere Vorlage wählen
                  </Link>
                </div>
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
              {[
                {
                  file: "payload.json",
                  term: "Eingaben",
                  text: "Alles, was im Formular stand, als strukturierte Daten.",
                },
                { file: "schema.json", term: "Schema", text: "Die Regeln, gegen die wir die Eingaben erneut prüfen." },
                { file: "manifest.json", term: "Manifest", text: "Welche Vorlage, welche Version, welcher Commit." },
              ].map((entry) => (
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
    </main>
  );
}
