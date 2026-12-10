import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { FileUp, Search } from "lucide-react";
import { useState } from "react";
import { CategoryLabel } from "@/components/category-label";
import { PdfInput, useOpenPdf } from "@/components/pdf-input";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatRelative } from "@/lib/format";
import { categories, categoryOf, findTemplate, recentDocuments, templates, type Template } from "@/mock/data";

function TemplateCard({ template }: { template: Template }) {
  return (
    <Link
      to="/mock/vorlagen/$templateId"
      params={{ templateId: template.id }}
      className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 transition-shadow outline-none hover:ring-primary/60 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div aria-hidden="true" className="flex h-28 items-end justify-center bg-secondary">
        <div className="flex h-24 w-32 flex-col gap-1.5 rounded-t-sm bg-background px-3 pt-3 shadow-sm">
          <span className={cn("h-1.5 w-10 rounded-full", categoryOf(template.category).swatch)} />
          <span className="h-1 w-14 rounded-full bg-muted-foreground/25" />
          <span className="mt-1.5 h-1.5 w-16 rounded-full bg-foreground/70" />
          <span className="h-1 w-full rounded-full bg-muted-foreground/25" />
          <span className="h-1 w-4/5 rounded-full bg-muted-foreground/25" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <CategoryLabel category={template.category} />
        <h3 className="font-bold tracking-tight">{template.name}</h3>
        <p className="text-sm text-muted-foreground">{template.description}</p>
        <p className="mt-auto flex flex-wrap gap-x-3.5 gap-y-1 pt-3 text-xs text-muted-foreground">
          <span className="font-mono">v{template.version}</span>
          <span>{template.fieldCount} Felder</span>
          <span>geändert {formatRelative(template.changedAt)}</span>
        </p>
      </div>
    </Link>
  );
}

function PdfDropzone() {
  const openPdf = useOpenPdf();
  const [dragging, setDragging] = useState(false);

  return (
    <label
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        openPdf(event.dataTransfer.files[0]);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center gap-2.5 rounded-xl border-2 border-dashed p-7 text-center transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        dragging ? "border-primary bg-primary/5" : "border-input/40 hover:border-primary/60",
      )}
    >
      <PdfInput onFile={openPdf} />
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"
      >
        <FileUp />
      </span>
      <strong>PDF weiterbearbeiten</strong>
      <span className="text-sm text-muted-foreground">
        Ziehe ein PDF hierher, das mit NeoReport erstellt wurde. Vorlage und alle Eingaben werden wiederhergestellt.
      </span>
      <span className={buttonVariants({ variant: "outline" })}>PDF auswählen</span>
    </label>
  );
}

function RecentDocuments() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="font-semibold">Zuletzt erstellt</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ItemGroup>
          {recentDocuments.map((document) => {
            const template = findTemplate(document.templateId);
            return (
              <Item
                key={document.aktenzeichen}
                size="sm"
                className="-mx-3"
                render={<Link to="/mock/import" search={{ datei: document.fileName }} />}
              >
                <ItemMedia>
                  <span
                    aria-hidden="true"
                    className={cn("size-2.5 rounded-[3px]", template && categoryOf(template.category).swatch)}
                  />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{template?.name}</ItemTitle>
                  <ItemDescription>
                    {document.recipient}
                    <span className="block font-mono">{document.aktenzeichen}</span>
                  </ItemDescription>
                </ItemContent>
                <span className="text-xs text-muted-foreground">{formatRelative(document.createdAt)}</span>
              </Item>
            );
          })}
        </ItemGroup>
      </CardContent>
    </Card>
  );
}

export function StartPage() {
  const { q = "", kategorie } = useSearch({ from: "/mock/" });
  const navigate = useNavigate({ from: "/mock/" });
  const needle = q.trim().toLowerCase();
  const items = templates.filter(
    (template) =>
      (!kategorie || template.category === kategorie) &&
      (!needle || `${template.name} ${template.description}`.toLowerCase().includes(needle)),
  );
  const where = kategorie ? ` in ${categoryOf(kategorie).label}` : "";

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
              placeholder="Vorlage suchen, z. B. Gebühr oder Anhörung"
              value={q}
              onChange={(event) =>
                void navigate({ search: (prev) => ({ ...prev, q: event.target.value }), replace: true })
              }
            />
          </InputGroup>
          <ToggleGroup
            aria-label="Nach Kategorie filtern"
            variant="outline"
            className="flex-wrap"
            value={[kategorie ?? "alle"]}
            onValueChange={(value) => {
              const next = categories.find((entry) => entry.id === value[0])?.id;
              void navigate({ search: (prev) => ({ ...prev, kategorie: next }), replace: true });
            }}
          >
            <ToggleGroupItem value="alle">
              Alle <span className="font-mono text-xs text-muted-foreground">{templates.length}</span>
            </ToggleGroupItem>
            {categories.map((entry) => (
              <ToggleGroupItem key={entry.id} value={entry.id}>
                <span aria-hidden="true" className={cn("size-2.5 rounded-[3px]", entry.swatch)} />
                {entry.label}
                <span className="font-mono text-xs text-muted-foreground">
                  {templates.filter((template) => template.category === entry.id).length}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {items.length} {items.length === 1 ? "Vorlage" : "Vorlagen"}
            {where}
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
                <EmptyDescription>
                  Für „{q}“ gibt es{where} keine Vorlage. Prüfe die Schreibweise oder suche in allen Kategorien.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => void navigate({ search: {}, replace: true })}>
                  In allen Vorlagen suchen
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>
        <aside className="flex flex-col gap-5">
          <PdfDropzone />
          <RecentDocuments />
        </aside>
      </div>
    </main>
  );
}
