import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { CircleAlert, RotateCcw, Search } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocumentTitle } from "@/lib/document-title";

export const page = "mx-auto max-w-7xl px-4 pt-6 pb-8 md:px-6 md:pt-8 md:pb-12";
export const resultGrid = "grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]";

// WHY: runs per mounted h1, so a button that unmounts itself also hands focus to the new heading
export function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function NotFound() {
  useDocumentTitle("Seite nicht gefunden");

  return (
    <main className={page}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Search />
          </EmptyMedia>
          <EmptyTitle>
            <h1>Seite nicht gefunden</h1>
          </EmptyTitle>
          <EmptyDescription>
            Diese Adresse gibt es in NeoReport nicht. Vielleicht ist der Link veraltet.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/" className={buttonVariants()}>
            Zur Startseite
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}

export function RouteError(props: ErrorComponentProps) {
  return (
    <main className={page}>
      <ErrorState {...props}>
        <Link to="/" className={buttonVariants({ variant: "outline" })}>
          Zur Startseite
        </Link>
      </ErrorState>
    </main>
  );
}

export function ErrorState({ error, children }: ErrorComponentProps & { children?: ReactNode }) {
  const router = useRouter();
  useDocumentTitle("Das hat nicht geklappt");
  const headingRef = useRef<HTMLHeadingElement>(null);
  // WHY: the failed page unmounts whatever held focus, it would fall back to body
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  // WHY: loaders throw German messages; TypeError and friends carry English browser text
  const message =
    error instanceof Error && error.name === "Error" ? error.message : "Die Seite konnte nicht geladen werden.";

  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CircleAlert />
        </EmptyMedia>
        <EmptyTitle>
          <h1 ref={headingRef} tabIndex={-1} className="outline-none">
            Das hat nicht geklappt
          </h1>
        </EmptyTitle>
        <EmptyDescription>{message} Prüfe deine Verbindung und versuch es noch einmal.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-2">
        <Button onClick={() => void router.invalidate()}>
          <RotateCcw data-icon="inline-start" />
          Erneut versuchen
        </Button>
        {children}
      </EmptyContent>
    </Empty>
  );
}

export function StartPending() {
  return (
    <main aria-busy="true" className={`${page} flex flex-col gap-8`}>
      <p role="status" className="sr-only">
        Vorlagen werden geladen…
      </p>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8.5 w-3/4" />
        <Skeleton className="h-5 w-3/5" />
      </div>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-8 rounded-lg" />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-28 rounded-lg" />
            ))}
          </div>
        </div>
        <Skeleton className="h-60 rounded-lg max-md:hidden" />
      </div>
    </main>
  );
}

export function FormularPending() {
  return (
    <main aria-busy="true" className={`${page} flex flex-col gap-6`}>
      <p role="status" className="sr-only">
        Vorlage wird geladen…
      </p>
      <Skeleton className="h-7 w-30" />
      <Skeleton className="h-8.5 w-60" />
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <div className="-mx-4 flex gap-2 overflow-hidden px-4 md:mx-0 md:grid md:grid-cols-4 md:px-0">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-18 w-52 shrink-0 rounded-md md:w-auto" />
            ))}
          </div>
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-3/10" />
              <Skeleton className="h-8 rounded-lg" />
            </div>
          ))}
        </div>
        <Skeleton className="aspect-[210/297] rounded-lg max-md:hidden" />
      </div>
    </main>
  );
}

export function FertigPending() {
  return (
    <main aria-busy="true" className={`${page} ${resultGrid}`}>
      <p role="status" className="sr-only">
        Dokument wird geladen…
      </p>
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-4">
          <Skeleton className="size-12 shrink-0 rounded-lg" />
          <div className="flex grow flex-col gap-2">
            <Skeleton className="h-7.5 w-50" />
            <Skeleton className="h-4.5 w-30" />
          </div>
        </div>
        <Skeleton className="h-24 rounded-lg" />
      </div>
      <Skeleton className="h-65 rounded-lg" />
    </main>
  );
}

export function DvelopPending() {
  return (
    <main aria-busy="true" className={`${page} flex flex-col gap-6`}>
      <p role="status" className="sr-only">
        Angaben aus d.velop werden geladen…
      </p>
      <Skeleton className="h-8.5 w-3/5" />
      <Skeleton className="h-5 w-2/5" />
      <div className={resultGrid}>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-18 rounded-lg" />
          <Skeleton className="h-18 rounded-lg" />
        </div>
        <Skeleton className="h-45 rounded-lg" />
      </div>
    </main>
  );
}

export function SerienbriefPending() {
  return (
    <main aria-busy="true" className={`${page} flex flex-col gap-6`}>
      <p role="status" className="sr-only">
        Serienbriefe werden geladen…
      </p>
      <Skeleton className="h-8.5 w-55" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-105 rounded-lg" />
      <Skeleton className="h-50 rounded-lg" />
    </main>
  );
}

export function SerienbriefBatchPending() {
  return (
    <main aria-busy="true" className={`${page} flex flex-col gap-6`}>
      <p role="status" className="sr-only">
        Serienbrief wird geladen…
      </p>
      <Skeleton className="h-7 w-35" />
      <Skeleton className="h-8.5 w-90 max-w-full" />
      <Skeleton className="h-30 rounded-lg" />
      <Skeleton className="h-75 rounded-lg" />
    </main>
  );
}

export function VerwaltungVorlagenPending() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <p role="status" className="sr-only">
        Vorlagenstand wird geladen…
      </p>
      <Skeleton className="h-8.5 w-80 max-w-full" />
      <Skeleton className="h-35 rounded-lg" />
      <Skeleton className="h-65 rounded-lg" />
    </div>
  );
}

export function VerwaltungAuftraegePending() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <p role="status" className="sr-only">
        Aufträge werden geladen…
      </p>
      <Skeleton className="h-8.5 w-50" />
      <Skeleton className="h-11 rounded-lg" />
      <Skeleton className="h-75 rounded-lg" />
    </div>
  );
}

export function VerwaltungProtokollPending() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <p role="status" className="sr-only">
        Protokoll wird geladen…
      </p>
      <Skeleton className="h-8.5 w-50" />
      <Skeleton className="h-22.5 rounded-lg" />
      <Skeleton className="h-90 rounded-lg" />
    </div>
  );
}

export function VerwaltungZugaengePending() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <p role="status" className="sr-only">
        Zugänge werden geladen…
      </p>
      <Skeleton className="h-8.5 w-40" />
      <Skeleton className="h-65 rounded-lg" />
      <Skeleton className="h-65 rounded-lg" />
    </div>
  );
}
