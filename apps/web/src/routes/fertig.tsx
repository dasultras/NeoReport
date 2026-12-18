import { Link, useLoaderData } from "@tanstack/react-router";
import { ArrowLeft, Check, CircleAlert, Download, ExternalLink, FileText, Link2Off, LogIn, Pencil } from "lucide-react";
import { type RefObject, use, useEffect, useRef, useState } from "react";
import { alertAction } from "@/components/dvelop-banner";
import { EnvelopeCard } from "@/components/envelope-card";
import { page, resultGrid } from "@/components/route-fallbacks";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { me } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import type { GeneratedDocument } from "@/lib/documents";
import { objectParam, repos } from "@/lib/dvelop";
import { dvelopExpired, errorToast } from "@/lib/error-texts";
import { formatFileSize } from "@/lib/format";

const adapterLabels: Record<string, string> = { alfresco: "Alfresco", dvelop: "d.velop", paperless: "Paperless-ngx" };

function LinkRepair({
  dms,
  heading,
}: {
  dms: NonNullable<GeneratedDocument["dms"]>;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const canRepair = use(me)?.role !== "reader";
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
      toast.add(errorToast("dvelopLink", response?.status));
      return;
    }
    setLinked(true);
    heading.current?.focus();
    toast.add({ type: "success", title: "Mit der Akte verknüpft" });
  }

  return (
    <Alert variant="destructive">
      <Link2Off />
      <AlertTitle>Datei gespeichert, Aktenlink fehlgeschlagen</AlertTitle>
      <AlertDescription>
        Das PDF liegt in d.velop als Dokument <span className="font-mono break-all">{dms.objectId}</span>, steht aber
        noch nicht in der Akte.
      </AlertDescription>
      {canRepair ? (
        <Button
          variant="outline"
          size="sm"
          disabled={repairing}
          focusableWhenDisabled
          onClick={() => repair(repoId, renderId)}
          className={alertAction}
        >
          {repairing ? <Spinner data-icon="inline-start" /> : null}
          {repairing ? "Wird verknüpft…" : "Aktenverknüpfung reparieren"}
        </Button>
      ) : null}
    </Alert>
  );
}

export function FertigPage() {
  const doc = useLoaderData({ from: "/app/fertig/$documentId" });
  const heading =
    doc === "expired"
      ? "d.velop-Sitzung abgelaufen"
      : !doc
        ? "Dokument nicht mehr verfügbar"
        : doc.dms
          ? "Im DMS abgelegt"
          : "PDF erzeugt";
  useDocumentTitle(heading);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // WHY: the triggering button unmounts on navigation, focus would fall back to body
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  if (typeof doc !== "object") {
    return (
      <main className={page}>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">{doc === "expired" ? <LogIn /> : <FileText />}</EmptyMedia>
            <EmptyTitle>
              <h1 ref={headingRef} tabIndex={-1} className="outline-none">
                {heading}
              </h1>
            </EmptyTitle>
            <EmptyDescription>
              {doc === "expired"
                ? dvelopExpired
                : "NeoReport hält erzeugte PDFs nur für das Konto bereit, das sie erzeugt hat, und nur begrenzt lange. Bei knappem Speicher fallen die ältesten früher weg. Im DMS abgelegte Dokumente findest du im DMS, alle anderen erzeugst du über das Formular neu."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {doc === "expired" ? (
              <a href="/" className={buttonVariants({ variant: "outline" })}>
                <ArrowLeft data-icon="inline-start" />
                Zurück zu d.velop
              </a>
            ) : (
              <Link to="/" className={buttonVariants({ variant: "outline" })}>
                Zur Startseite
              </Link>
            )}
          </EmptyContent>
        </Empty>
      </main>
    );
  }

  return (
    <main className={`${page} ${resultGrid}`}>
      <div className="flex flex-col gap-6">
        <header className="flex items-center gap-4">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success"
          >
            <Check className="size-7" />
          </span>
          <div className="flex flex-col gap-1">
            <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
              {heading}
            </h1>
            <p className="text-muted-foreground">{doc.title}</p>
          </div>
        </header>

        {doc.dms ? <LinkRepair dms={doc.dms} heading={headingRef} /> : null}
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

        <Card>
          <CardContent className="flex items-start gap-4">
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground"
            >
              <FileText className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="font-mono font-semibold break-all">{doc.fileName}</span>
              <span className="flex flex-wrap items-center gap-3 text-muted-foreground">
                {doc.pdf ? <span>{formatFileSize(doc.pdf.size)}</span> : null}
                {doc.dms ? (
                  <>
                    <span>DMS {adapterLabels[doc.dms.adapter] ?? doc.dms.adapter}</span>
                    <span className="break-all">
                      Dokument-ID <span className="font-mono">{doc.dms.objectId}</span>
                    </span>
                    {doc.dms.versionId ? (
                      <span className="break-all">
                        Version <span className="font-mono">{doc.dms.versionId}</span>
                      </span>
                    ) : null}
                  </>
                ) : null}
                <Badge variant="success">PDF/A-3b, archivfähig</Badge>
              </span>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-2 max-md:*:grow">
          {doc.pdf ? (
            <a href={doc.pdf.url} download={doc.fileName} className={buttonVariants()}>
              <Download data-icon="inline-start" />
              Herunterladen
            </a>
          ) : null}
          {doc.dms?.href ? (
            <a href={doc.dms.href} target="_blank" rel="noreferrer" className={buttonVariants()}>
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
              to="/vorlagen/$templateRepoId/$templateId"
              params={{ templateRepoId: doc.templateRepoId, templateId: doc.templateId }}
              search={doc.dms?.adapter === "alfresco" ? { dmsObjectId: doc.dms.objectId } : { dokument: doc.id }}
              className={buttonVariants({ variant: "outline" })}
            >
              <Pencil data-icon="inline-start" />
              Eingaben ändern
            </Link>
          )}
          <Link to="/" className={buttonVariants({ variant: "ghost" })}>
            Zur Startseite
          </Link>
        </div>
      </div>

      <EnvelopeCard manifest={doc.manifest} />
    </main>
  );
}
