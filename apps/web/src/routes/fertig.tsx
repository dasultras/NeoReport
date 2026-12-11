import { Link, useLoaderData } from "@tanstack/react-router";
import { Check, CircleAlert, Download, ExternalLink, Link2Off, Pencil } from "lucide-react";
import { useState } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import type { GeneratedDocument } from "@/lib/documents";
import { objectParam, repos } from "@/lib/dvelop";
import { formatNumber } from "@/lib/format";

const envelope = [
  { file: "payload.json", text: "Deine Eingaben als strukturierte Daten" },
  { file: "schema.json", text: "Regeln der Eingabemaske" },
  { file: "manifest.json", text: "Vorlage, Commit und Typst-Version" },
];

function LinkRepair({ dms }: { dms: NonNullable<GeneratedDocument["dms"]> }) {
  const [linked, setLinked] = useState(dms.linked !== false);
  const [repairing, setRepairing] = useState(false);
  const { repoId, renderId } = dms;
  if (linked || !repoId || !renderId) return null;

  async function repair(repo: string, render: string) {
    setRepairing(true);
    const response = await repos.objects[":docId"].link
      .$post({ param: objectParam(repo, dms.objectId), json: { renderId: render } })
      .catch(() => undefined);
    setRepairing(false);
    if (!response?.ok) {
      toast.add({
        type: "error",
        title: "Die Aktenverknüpfung ist wieder fehlgeschlagen.",
        description:
          response?.status === 401
            ? "Deine d.velop-Sitzung ist abgelaufen. Melde dich in d.velop neu an."
            : "Das PDF bleibt gespeichert. Versuch es gleich noch einmal.",
      });
      return;
    }
    setLinked(true);
    toast.add({ type: "success", title: "Mit der Akte verknüpft" });
  }

  return (
    <Alert variant="destructive">
      <Link2Off />
      <AlertTitle>Datei gespeichert, Aktenlink fehlgeschlagen</AlertTitle>
      <AlertDescription>
        Das PDF liegt in d.velop als Dokument <span className="font-mono">{dms.objectId}</span>, steht aber noch nicht
        in der Akte. {dms.linkError}
      </AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" disabled={repairing} onClick={() => repair(repoId, renderId)}>
          {repairing ? <Spinner data-icon="inline-start" /> : null}
          Aktenverknüpfung reparieren
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function FertigPage() {
  const doc = useLoaderData({ from: "/app/fertig/$documentId" });

  if (!doc) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Dokument nicht mehr verfügbar</EmptyTitle>
            <EmptyDescription>
              NeoReport hält erzeugte PDFs nur für das Konto bereit, das sie erzeugt hat, und nur begrenzt lange. Bei
              knappem Speicher fallen die ältesten früher weg. Im DMS abgelegte Dokumente findest du im DMS, alle
              anderen erzeugst du über das Formular neu.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link to="/" className={buttonVariants({ variant: "outline" })}>
              Zur Startseite
            </Link>
          </EmptyContent>
        </Empty>
      </main>
    );
  }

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
            <h1 className="text-3xl font-bold tracking-tight">{doc.dms ? "Im DMS abgelegt" : "PDF erzeugt"}</h1>
            <p className="text-muted-foreground">{doc.title}</p>
          </div>
        </header>

        {doc.dms ? <LinkRepair dms={doc.dms} /> : null}
        {doc.dms?.warnings?.length ? (
          <Alert>
            <CircleAlert />
            <AlertTitle>PDF gespeichert, DMS-Hinweise zur Ablage</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-5">
                {[
                  ...new Set(doc.dms.warnings.map(({ label, message }) => (label ? `${label}: ${message}` : message))),
                ].map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-x-5 gap-y-4">
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
              <span className="font-mono font-semibold break-all">{doc.fileName}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                {doc.pdf ? <span>{formatNumber(Math.ceil(doc.pdf.size / 1024))} KB</span> : null}
                {doc.dms ? (
                  <>
                    <span>
                      DMS <span className="font-mono text-foreground">{doc.dms.adapter}</span>
                    </span>
                    <span>
                      Dokument-ID <span className="font-mono text-foreground">{doc.dms.objectId}</span>
                    </span>
                    {doc.dms.versionId ? (
                      <span>
                        Version <span className="font-mono text-foreground">{doc.dms.versionId}</span>
                      </span>
                    ) : null}
                  </>
                ) : null}
                <Badge variant="success">PDF/A-3b, archivfähig</Badge>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {doc.pdf ? (
                <a href={doc.pdf.url} download={doc.fileName} className={buttonVariants({ variant: "outline" })}>
                  <Download data-icon="inline-start" />
                  Herunterladen
                </a>
              ) : null}
              {doc.dms?.href ? (
                <a
                  href={doc.dms.href}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline" })}
                >
                  <ExternalLink data-icon="inline-start" />
                  Im DMS öffnen
                </a>
              ) : null}
              {doc.dms?.adapter === "dvelop" && doc.dms.repoId ? (
                <Link
                  to="/dms/dvelop"
                  search={{ repoId: doc.dms.repoId, docId: doc.dms.objectId, mode: "edit" }}
                  className={buttonVariants({ variant: "outline" })}
                >
                  <Pencil data-icon="inline-start" />
                  Eingaben ändern
                </Link>
              ) : (
                <Link
                  to="/vorlagen/$templateId"
                  params={{ templateId: doc.templateId }}
                  search={{ dokument: doc.id }}
                  className={buttonVariants({ variant: "outline" })}
                >
                  <Pencil data-icon="inline-start" />
                  Eingaben ändern
                </Link>
              )}
            </div>
          </CardContent>
        </Card>

        <Link to="/" className={buttonVariants({ variant: "ghost", className: "self-start" })}>
          Zur Startseite
        </Link>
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
          {doc.manifest === undefined ? null : (
            <pre className="overflow-x-auto rounded-lg bg-secondary p-3.5 font-mono text-xs leading-relaxed">
              {JSON.stringify(doc.manifest, null, 2)}
            </pre>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
