import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, FolderOpen } from "lucide-react";
import { useState } from "react";
import { CategoryLabel } from "@/components/category-label";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { findAkte, templatesFor } from "@/mock/data";

export function AktePage() {
  const { akteId } = useParams({ from: "/mock/akte/$akteId" });
  const akte = findAkte(akteId);
  const choices = akte ? templatesFor(akte) : [];
  const [selectedId, setSelectedId] = useState(choices[0]?.id);
  const selected = choices.find((template) => template.id === selectedId);

  if (!akte) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Akte nicht gefunden</EmptyTitle>
            <EmptyDescription>Starte das Dokument noch einmal aus der Akte in d.velop.</EmptyDescription>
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

  return (
    <>
      <div className="border-b bg-secondary">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2.5 text-sm">
          <Badge variant="outline">
            <FolderOpen data-icon="inline-start" />
            Aus d.velop gestartet
          </Badge>
          <nav aria-label="Herkunft in d.velop" className="grow basis-72">
            <ol className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <li>{akte.ordner}</li>
              <li aria-hidden="true">/</li>
              <li className="font-semibold text-foreground">{akte.title}</li>
              <li className="font-mono">{akte.aktenzeichen}</li>
            </ol>
          </nav>
          <Button variant="ghost" size="sm" onClick={() => window.history.back()}>
            <ArrowLeft data-icon="inline-start" />
            Zurück zu d.velop
          </Button>
        </div>
      </div>
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-9">
        <header className="flex max-w-2xl flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-tight">Dokument für {akte.title} erstellen</h1>
          <p className="text-muted-foreground">
            Hier stehen nur Vorlagen, die zur Aktenkategorie {akte.kategorie} passen. Angaben aus der Akte sind im
            Formular schon eingetragen.
          </p>
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <form className="flex flex-col gap-6" onSubmit={(event) => event.preventDefault()}>
            <FieldSet>
              <FieldLegend>{choices.length} passende Vorlagen</FieldLegend>
              <RadioGroup value={selectedId ?? null} onValueChange={(value) => setSelectedId(String(value))}>
                {choices.map((template) => (
                  <FieldLabel key={template.id} htmlFor={`vorlage-${template.id}`}>
                    <Field orientation="horizontal">
                      <RadioGroupItem id={`vorlage-${template.id}`} value={template.id} />
                      <FieldContent>
                        <FieldTitle>
                          {template.name}
                          <CategoryLabel category={template.category} className="font-medium" />
                        </FieldTitle>
                        <FieldDescription>{template.description}</FieldDescription>
                      </FieldContent>
                      <span className="font-mono text-xs text-muted-foreground">v{template.version}</span>
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </FieldSet>
            {selected ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link
                  to="/mock/vorlagen/$templateId"
                  params={{ templateId: selected.id }}
                  search={{ akte: akte.id }}
                  className={buttonVariants({ size: "lg" })}
                >
                  Weiter mit {selected.name}
                  <ChevronRight data-icon="inline-end" />
                </Link>
                <span className="text-sm text-muted-foreground">
                  Das fertige PDF legst du am Ende direkt in dieser Akte ab.
                </span>
              </div>
            ) : null}
          </form>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2 className="font-semibold">Aus der Akte übernommen</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <dl className="flex flex-col gap-3">
                {akte.facts.map((fact) => (
                  <div key={fact.label} className="flex flex-col gap-0.5">
                    <dt className="text-xs font-semibold text-muted-foreground">{fact.label}</dt>
                    <dd className={fact.mono ? "font-mono" : undefined}>{fact.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-muted-foreground">{akte.missingHint}</p>
            </CardContent>
          </Card>
        </div>
      </main>
    </>
  );
}
