import { createSchemaUtils } from "@rjsf/utils";
import { Link, useLoaderData, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight, FolderOpen, LogIn, Pencil } from "lucide-react";
import { useState } from "react";
import { defaultFormStateBehavior, validator } from "@/components/rjsf";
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
import { saveDocument } from "@/lib/documents";
import { clientUrl, type loadDvelopContext } from "@/lib/dvelop";
import { isRecord, migratePayload } from "@/lib/migrate";

type Created = Extract<Awaited<ReturnType<typeof loadDvelopContext>>, { kind: "create" }>;
type Context = Created["context"];
type Choice = Created["templates"][number];

function Notice({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {children ?? (
            <Link to="/" className={buttonVariants({ variant: "outline" })}>
              Zur Startseite
            </Link>
          )}
        </EmptyContent>
      </Empty>
    </main>
  );
}

function Origin({ context }: { context: Context }) {
  return (
    <div className="border-b bg-secondary">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2.5 text-sm">
        <Badge variant="outline">
          <FolderOpen data-icon="inline-start" />
          Aus d.velop gestartet
        </Badge>
        <nav aria-label="Herkunft in d.velop" className="grow basis-72">
          <ol className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <li>{context.category.name}</li>
            <li aria-hidden="true">/</li>
            <li className="font-mono font-semibold text-foreground">{context.objectId}</li>
          </ol>
        </nav>
      </div>
    </div>
  );
}

function Facts({ context }: { context: Context }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="font-semibold">Aus d.velop übernommen</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {context.properties.length > 0 ? (
          <dl className="flex flex-col gap-3">
            {context.properties.map((property) => (
              <div key={property.label} className="flex flex-col gap-0.5">
                <dt className="text-xs font-semibold text-muted-foreground">{property.label}</dt>
                <dd className="break-words">{property.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-muted-foreground">Das Objekt hat keine Eigenschaften mit Werten.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Choices({
  choices,
  selectedId,
  onSelect,
}: {
  choices: Choice[];
  selectedId: string | undefined;
  onSelect: (bindingId: string) => void;
}) {
  return (
    <FieldSet>
      <FieldLegend>
        {choices.length} {choices.length === 1 ? "passende Ablage" : "passende Ablagen"}
      </FieldLegend>
      <RadioGroup value={selectedId ?? null} onValueChange={(value) => onSelect(String(value))}>
        {choices.map((choice) => (
          <FieldLabel key={choice.bindingId} htmlFor={`ablage-${choice.bindingId}`}>
            <Field orientation="horizontal">
              <RadioGroupItem id={`ablage-${choice.bindingId}`} value={choice.bindingId} />
              <FieldContent>
                <FieldTitle>{choice.title}</FieldTitle>
                <FieldDescription>
                  Vorlage {choice.templateTitle}, abgelegt als {choice.targetCategory.name}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

export function DvelopPage() {
  const search = useSearch({ from: "/dms/dvelop" });
  const data = useLoaderData({ from: "/dms/dvelop" });
  const navigate = useNavigate();
  const choices = data.kind === "create" ? data.templates : data.kind === "edit" ? data.bindings : [];
  const [selectedId, setSelectedId] = useState(choices[0]?.bindingId);
  const selected = choices.find((choice) => choice.bindingId === selectedId);

  if (data.kind === "expired") {
    return (
      <Notice
        title="d.velop-Sitzung abgelaufen"
        description="Melde dich in d.velop neu an. Danach geht es hier mit demselben Objekt weiter."
      >
        <a href={clientUrl(search.repoId, search.docId, search.mode)} className={buttonVariants()}>
          <LogIn data-icon="inline-start" />
          Neu anmelden
        </a>
      </Notice>
    );
  }
  if (data.kind === "failed") return <Notice title={data.title} description={data.description} />;

  const { context } = data;
  const empty = (
    <p className="text-muted-foreground">
      Für die Kategorie {context.category.name} ist in NeoReport keine Ablage eingerichtet. Wende dich an die
      Administration.
    </p>
  );

  if (data.kind === "create") {
    return (
      <>
        <Origin context={context} />
        <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-9">
          <header className="flex max-w-2xl flex-col gap-1.5">
            <h1 className="text-3xl font-bold tracking-tight">
              Dokument {context.isFolder ? "in" : "zu"} {context.category.name} {context.objectId} erstellen
            </h1>
            <p className="text-muted-foreground">
              Hier stehen nur Vorlagen, die zu diesem Objekt passen. Angaben aus d.velop sind im Formular schon
              eingetragen.
            </p>
          </header>
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="flex flex-col gap-6">
              {choices.length > 0 ? (
                <Choices choices={choices} selectedId={selectedId} onSelect={setSelectedId} />
              ) : (
                empty
              )}
              {selected ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Link
                    to="/vorlagen/$templateId"
                    params={{ templateId: selected.templateId }}
                    search={{ repoId: search.repoId, docId: search.docId, bindingId: selected.bindingId }}
                    className={buttonVariants({ size: "lg" })}
                  >
                    Weiter mit {selected.title}
                    <ChevronRight data-icon="inline-end" />
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    {context.isFolder
                      ? "Das fertige PDF legst du am Ende direkt in dieser Akte ab."
                      : "Das fertige PDF legst du am Ende als eigenes Dokument in d.velop ab."}
                  </span>
                </div>
              ) : null}
            </div>
            <Facts context={context} />
          </div>
        </main>
      </>
    );
  }

  const title = data.currentSchema.title ?? data.templateId;

  const edit = async (choice: Choice) => {
    const schemaUtils = createSchemaUtils(validator, data.currentSchema, defaultFormStateBehavior);
    const { payload } = migratePayload(schemaUtils, data.currentSchema, data.payload);
    const filled = schemaUtils.getDefaultFormState(data.currentSchema, payload);
    const document = saveDocument({
      templateId: data.templateId,
      title,
      fileName: `${data.templateId}.pdf`,
      payload: isRecord(filled) ? filled : {},
      manifest: data.manifest,
    });
    await navigate({
      to: "/vorlagen/$templateId",
      params: { templateId: data.templateId },
      search: {
        dokument: document.id,
        repoId: search.repoId,
        docId: search.docId,
        bindingId: choice.bindingId,
        version: data.baseVersionId,
      },
    });
  };

  return (
    <>
      <Origin context={context} />
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-9">
        <header className="flex max-w-2xl flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-tight">{title} bearbeiten</h1>
          <p className="text-muted-foreground">
            NeoReport liest die Eingaben aus Version <span className="font-mono">{data.baseVersionId}</span> von
            Dokument <span className="font-mono">{context.objectId}</span>. Das Ergebnis legst du als neue Version
            desselben Dokuments ab.
          </p>
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex flex-col gap-6">
            {choices.length > 1 ? <Choices choices={choices} selectedId={selectedId} onSelect={setSelectedId} /> : null}
            {choices.length === 0 ? empty : null}
            {selected ? (
              <Button size="lg" className="self-start" onClick={() => edit(selected)}>
                <Pencil data-icon="inline-start" />
                Eingaben bearbeiten
              </Button>
            ) : null}
          </div>
          <Facts context={context} />
        </div>
      </main>
    </>
  );
}
