import { Link, useLoaderData, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { ChevronRight, CircleAlert, FolderOpen, LogIn, type LucideIcon, Pencil, RotateCcw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { page, resultGrid } from "@/components/route-fallbacks";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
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
import { useDocumentTitle } from "@/lib/document-title";
import { clientUrl, type loadDvelopContext } from "@/lib/dvelop";

type Created = Extract<Awaited<ReturnType<typeof loadDvelopContext>>, { kind: "create" }>;
type Context = Created["context"];
type Choice = Created["templates"][number];

const headingClass = "text-3xl font-bold tracking-[-0.03em] outline-none";

// WHY: runs per mounted h1, so "Erneut versuchen" (which unmounts itself) also hands focus to the new heading
function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

function Notice({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <main className={page}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon />
          </EmptyMedia>
          <EmptyTitle>
            <h1 ref={focusHeading} tabIndex={-1} className="outline-none">
              {title}
            </h1>
          </EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {children ? <EmptyContent>{children}</EmptyContent> : null}
      </Empty>
    </main>
  );
}

function Origin({ context }: { context: Context }) {
  return (
    <div className="border-b bg-secondary">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-sm md:px-6 md:py-2.5">
        <Badge variant="outline">
          <FolderOpen data-icon="inline-start" />
          Aus d.velop gestartet
        </Badge>
        <ol aria-label="Herkunft in d.velop" className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <li>{context.category.name}</li>
          <li aria-hidden="true">/</li>
          <li className="font-mono font-semibold text-foreground">{context.objectId}</li>
        </ol>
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
              <div key={property.label} className="flex flex-col gap-1">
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

function choiceKey(choice: Choice) {
  return `${choice.templateRepoId}/${choice.bindingId}`;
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
      <FieldLegend variant="label" className="mb-2">
        {choices.length} {choices.length === 1 ? "passende Ablage" : "passende Ablagen"}
      </FieldLegend>
      <RadioGroup value={selectedId ?? null} onValueChange={(value) => onSelect(String(value))} className="gap-3">
        {choices.map((choice) => (
          <FieldLabel key={choiceKey(choice)} variant="option" htmlFor={`ablage-${choiceKey(choice)}`}>
            <Field orientation="horizontal">
              <RadioGroupItem id={`ablage-${choiceKey(choice)}`} value={choiceKey(choice)} />
              <FieldContent>
                <FieldTitle>{choice.title}</FieldTitle>
                <FieldDescription>
                  Vorlage {choice.templateRepoId} / {choice.templateTitle}, abgelegt als {choice.targetCategory.name}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

function NoBinding({ context }: { context: Context }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderOpen />
        </EmptyMedia>
        <EmptyTitle>Keine Ablage eingerichtet</EmptyTitle>
        <EmptyDescription>
          Für die Kategorie {context.category.name} ist in NeoReport keine Ablage eingerichtet. Wende dich an die
          Administration.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function DvelopPage() {
  const search = useSearch({ from: "/dms/dvelop" });
  const data = useLoaderData({ from: "/dms/dvelop" });
  const navigate = useNavigate();
  const router = useRouter();
  const choices = data.kind === "create" ? data.templates : data.kind === "edit" ? data.bindings : [];
  const [selectedId, setSelectedId] = useState<string>();
  // WHY: "Erneut versuchen" keeps this page mounted, so the default must follow the reloaded choices
  const selected = choices.find((choice) => choiceKey(choice) === selectedId) ?? choices[0];
  const heading =
    data.kind === "expired"
      ? "d.velop-Sitzung abgelaufen"
      : data.kind === "failed"
        ? data.title
        : data.kind === "create"
          ? `Dokument ${data.context.isFolder ? "in" : "zu"} ${data.context.category.name} ${data.context.objectId} erstellen`
          : `${data.currentSchema.title ?? data.templateId} bearbeiten`;
  useDocumentTitle(heading);

  if (data.kind === "expired") {
    return (
      <Notice
        title={heading}
        description="Melde dich in d.velop neu an. Danach geht es hier mit demselben Objekt weiter."
        icon={LogIn}
      >
        <a href={clientUrl(search.repoId, search.docId, search.mode)} className={buttonVariants()}>
          <LogIn data-icon="inline-start" />
          Neu anmelden
        </a>
      </Notice>
    );
  }
  if (data.kind === "failed") {
    return (
      <Notice title={heading} description={data.description} icon={data.icon ?? CircleAlert}>
        {data.retry ? (
          <Button onClick={() => void router.invalidate()}>
            <RotateCcw data-icon="inline-start" />
            Erneut versuchen
          </Button>
        ) : null}
      </Notice>
    );
  }

  const { context } = data;

  if (data.kind === "create") {
    return (
      <>
        <Origin context={context} />
        <main className={`${page} flex flex-col gap-8`}>
          <header className="flex max-w-2xl flex-col gap-1.5">
            <h1 ref={focusHeading} tabIndex={-1} className={headingClass}>
              {heading}
            </h1>
            <p className="text-muted-foreground">
              Hier stehen nur Vorlagen, die zu diesem Objekt passen. Angaben aus d.velop sind im Formular schon
              eingetragen.
            </p>
          </header>
          <div className={resultGrid}>
            <div className="flex flex-col gap-6">
              {choices.length > 0 ? (
                <Choices choices={choices} selectedId={selected && choiceKey(selected)} onSelect={setSelectedId} />
              ) : (
                <NoBinding context={context} />
              )}
              {selected ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    to="/vorlagen/$templateRepoId/$templateId"
                    params={{ templateRepoId: selected.templateRepoId, templateId: selected.templateId }}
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

  const edit = (choice: Choice) => {
    void navigate({
      to: "/vorlagen/$templateRepoId/$templateId",
      params: { templateRepoId: data.templateRepoId, templateId: data.templateId },
      search: {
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
      <main className={`${page} flex flex-col gap-8`}>
        <header className="flex max-w-2xl flex-col gap-1.5">
          <h1 ref={focusHeading} tabIndex={-1} className={headingClass}>
            {heading}
          </h1>
          <p className="text-muted-foreground">
            NeoReport liest die Eingaben aus Version <span className="font-mono text-sm">{data.baseVersionId}</span> von
            Dokument <span className="font-mono text-sm">{context.objectId}</span>. Das Ergebnis legst du als neue
            Version desselben Dokuments ab.
          </p>
        </header>
        <div className={resultGrid}>
          <div className="flex flex-col gap-6">
            {choices.length > 1 ? (
              <Choices choices={choices} selectedId={selected && choiceKey(selected)} onSelect={setSelectedId} />
            ) : null}
            {choices.length === 0 ? <NoBinding context={context} /> : null}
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
