import { Link, useLoaderData, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import type { InferResponseType } from "hono/client";
import { FileUp, Search } from "lucide-react";
import { useRef, useState } from "react";
import { handOverPdf, PdfDropzone, PdfInput } from "@/components/pdf-input";
import { page } from "@/components/route-fallbacks";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { api } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";

type TemplateSummary = InferResponseType<typeof api.api.v1.templates.$get, 200>[number];

function TemplateCard({ template, folder }: { template: TemplateSummary; folder?: string }) {
  return (
    <Link
      to="/vorlagen/$templateRepoId/$templateId"
      params={{ templateRepoId: template.templateRepoId, templateId: template.id }}
      search={{ dmsObjectId: folder }}
      title={template.title}
      className="flex h-full flex-col gap-2 rounded-lg bg-card p-4 ring-1 ring-foreground/10 outline-none hover:ring-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid active:bg-secondary"
    >
      <h3 className="line-clamp-2 font-semibold tracking-[-0.01em]">{template.title}</h3>
      <span className="text-sm text-muted-foreground">{template.repositoryName}</span>
      {template.description ? (
        <p className="line-clamp-3 text-sm text-muted-foreground">{template.description}</p>
      ) : null}
    </Link>
  );
}

export function StartPage() {
  useDocumentTitle("Neues Dokument erstellen");
  const { templates, folderName } = useLoaderData({ from: "/app/" });
  const { q = "", alfrescoFolder } = useSearch({ from: "/app/" });
  const navigate = useNavigate({ from: "/" });
  const [descending, setDescending] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const needle = q.trim().toLowerCase();
  const items = templates
    .filter(
      (template) =>
        !needle ||
        `${template.repositoryName} ${template.title} ${template.description ?? ""}`.toLowerCase().includes(needle),
    )
    .toSorted((a, b) => (descending ? -1 : 1) * a.title.localeCompare(b.title, "de"));

  function openPdf(file: File) {
    handOverPdf(file);
    void navigate({ to: "/import" });
  }

  return (
    <main className={`${page} flex flex-col gap-8`}>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-[-0.03em]">Neues Dokument erstellen</h1>
        <p className="text-muted-foreground">
          {folderName
            ? `Wähle eine Vorlage für den Alfresco-Ordner „${folderName}“.`
            : "Wähle eine Vorlage. Die Eingabemaske führt dich durch alle Angaben, die Vorschau zeigt dabei sofort das fertige Dokument."}
        </p>
      </header>
      <label
        className={cn(
          buttonVariants({ variant: "outline", size: "lg" }),
          "-mt-3 w-full cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid md:hidden",
        )}
      >
        <PdfInput onPdf={openPdf} />
        <FileUp data-icon="inline-start" />
        PDF weiterbearbeiten
      </label>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="vorlagen" className="flex flex-col gap-4">
          <h2 id="vorlagen" className="sr-only">
            Vorlagen
          </h2>
          <div className="flex flex-wrap gap-2">
            <InputGroup className="grow basis-80">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                type="search"
                aria-label="Vorlagen durchsuchen"
                placeholder="Vorlage suchen, z. B. Rechnung oder Brief"
                value={q}
                onChange={(event) =>
                  void navigate({ search: { q: event.target.value, alfrescoFolder }, replace: true })
                }
              />
            </InputGroup>
            <NativeSelect
              aria-label="Sortierung"
              className="min-w-37.5"
              value={descending ? "desc" : "asc"}
              onChange={(event) => setDescending(event.target.value === "desc")}
            >
              <NativeSelectOption value="asc">Titel, A–Z</NativeSelectOption>
              <NativeSelectOption value="desc">Titel, Z–A</NativeSelectOption>
            </NativeSelect>
          </div>
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {items.length} {items.length === 1 ? "Vorlage" : "Vorlagen"}
          </p>
          {items.length > 0 ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
              {items.map((template) => (
                <li key={`${template.templateRepoId}/${template.id}`}>
                  <TemplateCard template={template} folder={alfrescoFolder} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search />
                </EmptyMedia>
                <EmptyTitle>Keine passende Vorlage</EmptyTitle>
                <EmptyDescription>Für „{q}“ gibt es keine Vorlage. Prüfe die Schreibweise.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigate({ search: { alfrescoFolder }, replace: true });
                    searchRef.current?.focus();
                  }}
                >
                  Alle Vorlagen zeigen
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>
        <aside className="max-md:hidden">
          <PdfDropzone
            title="PDF weiterbearbeiten"
            description="Ziehe ein PDF hierher, das mit NeoReport erstellt wurde. Vorlage und alle Eingaben werden wiederhergestellt."
            onPdf={openPdf}
          />
        </aside>
      </div>
    </main>
  );
}
