import { Link, useLoaderData, useNavigate, useSearch } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { handOverPdf, PdfDropzone } from "@/components/pdf-input";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";

type TemplateSummary = { id: string; title: string; description?: string };

function TemplateCard({ template }: { template: TemplateSummary }) {
  return (
    <Link
      to="/vorlagen/$templateId"
      params={{ templateId: template.id }}
      className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 transition-shadow outline-none hover:ring-primary/60 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div aria-hidden="true" className="flex h-28 items-end justify-center bg-secondary">
        <div className="flex h-24 w-32 flex-col gap-1.5 rounded-t-sm bg-background px-3 pt-3 shadow-sm">
          <span className="h-1.5 w-10 rounded-full bg-primary" />
          <span className="h-1 w-14 rounded-full bg-muted-foreground/25" />
          <span className="mt-1.5 h-1.5 w-16 rounded-full bg-foreground/70" />
          <span className="h-1 w-full rounded-full bg-muted-foreground/25" />
          <span className="h-1 w-4/5 rounded-full bg-muted-foreground/25" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <h3 className="font-bold tracking-tight">{template.title}</h3>
        {template.description ? <p className="text-sm text-muted-foreground">{template.description}</p> : null}
      </div>
    </Link>
  );
}

export function StartPage() {
  const templates = useLoaderData({ from: "/app/" });
  const { q = "" } = useSearch({ from: "/app/" });
  const navigate = useNavigate({ from: "/" });
  const needle = q.trim().toLowerCase();
  const items = templates.filter(
    (template) => !needle || `${template.title} ${template.description ?? ""}`.toLowerCase().includes(needle),
  );

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-9">
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight">Neues Dokument erstellen</h1>
        <p className="text-muted-foreground">
          Wähle eine Vorlage. Die Eingabemaske führt dich durch alle Angaben, die Vorschau zeigt dabei sofort das
          fertige Dokument.
        </p>
      </header>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="vorlagen" className="flex flex-col gap-4">
          <h2 id="vorlagen" className="sr-only">
            Vorlagen
          </h2>
          <InputGroup className="h-11">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Vorlagen durchsuchen"
              placeholder="Vorlage suchen, z. B. Rechnung oder Brief"
              value={q}
              onChange={(event) => void navigate({ search: { q: event.target.value }, replace: true })}
            />
          </InputGroup>
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {items.length} {items.length === 1 ? "Vorlage" : "Vorlagen"}
          </p>
          {items.length > 0 ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
              {items.map((template) => (
                <li key={template.id}>
                  <TemplateCard template={template} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty className="border border-dashed">
              <EmptyHeader>
                <EmptyTitle>Keine passende Vorlage</EmptyTitle>
                <EmptyDescription>Für „{q}“ gibt es keine Vorlage. Prüfe die Schreibweise.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => void navigate({ search: {}, replace: true })}>
                  Alle Vorlagen zeigen
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>
        <aside>
          <PdfDropzone
            onPdf={(file) => {
              handOverPdf(file);
              void navigate({ to: "/import" });
            }}
          />
        </aside>
      </div>
    </main>
  );
}
