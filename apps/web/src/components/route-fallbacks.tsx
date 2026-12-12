import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { CircleAlert, RotateCcw, Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useDocumentTitle } from "@/lib/document-title";

const page = "mx-auto max-w-7xl px-4 pt-6 pb-8 md:px-6 md:pt-8 md:pb-12";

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

export function RouteError({ error }: ErrorComponentProps) {
  const router = useRouter();
  useDocumentTitle("Das hat nicht geklappt");
  // WHY: loaders throw German messages; TypeError and friends carry English browser text
  const message =
    error instanceof Error && error.name === "Error" ? error.message : "Die Seite konnte nicht geladen werden.";

  return (
    <main className={page}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleAlert />
          </EmptyMedia>
          <EmptyTitle>
            <h1>Das hat nicht geklappt</h1>
          </EmptyTitle>
          <EmptyDescription>{message} Prüfe deine Verbindung und versuch es noch einmal.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center gap-2">
          <Button onClick={() => void router.invalidate()}>
            <RotateCcw data-icon="inline-start" />
            Erneut versuchen
          </Button>
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            Zur Startseite
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}
