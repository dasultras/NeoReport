import Form from "@rjsf/core";
import { createSchemaUtils, toErrorSchema, type RJSFValidationError } from "@rjsf/utils";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, ChevronLeft, ChevronRight, CircleAlert, FileText, FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CategoryLabel } from "@/components/category-label";
import { fieldId, templates, transformErrors, validator, widgets } from "@/components/rjsf";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  akteUiSchema,
  BaugenehmigungPreview,
  importedPayload,
  pageTwoStep,
  prefill,
  schema,
  uiSchema,
  type BaugenehmigungData,
} from "@/mock/baugenehmigung";
import { findAkte, findTemplate, type Template } from "@/mock/data";
import { createDocument, findDocument } from "@/mock/store";

const schemaUtils = createSchemaUtils(validator, schema);

const steps = Object.keys(schema.properties ?? {}).map((key) => ({
  key,
  label: String(uiSchema[key]?.["ui:step"] ?? key),
}));

function withDefaults(data: BaugenehmigungData): BaugenehmigungData {
  const result = schemaUtils.getDefaultFormState(schema, data);
  return result === undefined || Array.isArray(result) ? data : result;
}

function stepOf(error: RJSFValidationError): string {
  return error.property?.split(".")[1] ?? "";
}

function fieldIdOf(error: RJSFValidationError): string {
  return fieldId(error.property?.slice(1) ?? "");
}

function missingText(count: number): string {
  return `${count} ${count === 1 ? "Angabe fehlt" : "Angaben fehlen"}`;
}

function focusField(id: string) {
  const target = document.getElementById(id) ?? document.getElementById(`${id}-0`);
  const control = target?.matches("input, select, textarea, button")
    ? target
    : target?.querySelector<HTMLElement>("input, select, textarea, button");
  control?.focus();
}

function TemplateForm({ template }: { template: Template }) {
  const search = useSearch({ from: "/mock/vorlagen/$templateId" });
  const navigate = useNavigate({ from: "/mock/vorlagen/$templateId" });
  const akte = findAkte(search.akte);
  const [formData, setFormData] = useState(() =>
    withDefaults(findDocument(search.dokument)?.data ?? (search.import ? importedPayload : akte ? prefill(akte) : {})),
  );
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  const [focusId, setFocusId] = useState<string>();
  const [page, setPage] = useState<1 | 2>(1);
  const [markAll, setMarkAll] = useState(false);
  const [generating, setGenerating] = useState(false);
  const pendingFocus = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!pendingFocus.current) return;
    focusField(pendingFocus.current);
    pendingFocus.current = undefined;
  });

  const stepIndex = Math.min((search.schritt ?? 1) - 1, steps.length - 1);
  const current = steps[stepIndex];
  if (!current) throw new Error(`Template ${template.id} has no steps`);
  const next = steps[stepIndex + 1];

  const { errors } = validator.validateFormData(formData, schema, undefined, transformErrors);
  const shown = errors.filter((error) => revealAll || visited.has(stepOf(error)) || touched.has(fieldIdOf(error)));
  const missingIn = (key: string) => errors.filter((error) => stepOf(error) === key).length;
  const complete = errors.length === 0;

  const goToStep = (index: number) => {
    const target = steps[index];
    if (!target) return;
    setVisited((previous) => new Set(previous).add(current.key));
    setPage(target.key === pageTwoStep ? 2 : 1);
    void navigate({ search: (previous) => ({ ...previous, schritt: index + 1 }), resetScroll: false });
  };

  function showMissing() {
    const first = errors[0];
    if (!first) return;
    setRevealAll(true);
    pendingFocus.current = fieldIdOf(first);
    goToStep(steps.findIndex((step) => step.key === stepOf(first)));
  }

  async function generate() {
    setGenerating(true);
    try {
      const created = await createDocument(template, formData, akte?.id);
      await navigate({ to: "/mock/fertig/$documentId", params: { documentId: created.id } });
    } catch (error) {
      setGenerating(false);
      toast.add({
        type: "error",
        title: "Das PDF konnte nicht erzeugt werden.",
        description: error instanceof Error ? error.message : "Versuch es gleich noch einmal.",
      });
    }
  }

  const generateButton = (
    <Button size="lg" disabled={!complete || generating} onClick={generate}>
      {generating ? <Spinner data-icon="inline-start" /> : <FileText data-icon="inline-start" />}
      {generating ? "PDF wird erzeugt…" : "PDF erzeugen"}
    </Button>
  );

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Link to="/mock" className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 self-start" })}>
            <ChevronLeft data-icon="inline-start" />
            Alle Vorlagen
          </Link>
          <h1 className="text-3xl font-bold tracking-tight">{template.name}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <CategoryLabel category={template.category} />
            <span className="font-mono text-xs text-muted-foreground">v{template.version}</span>
            {akte ? (
              <Badge variant="secondary">
                <FolderOpen data-icon="inline-start" />
                Akte {akte.title}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {complete ? null : (
            <Button variant="outline" size="lg" onClick={showMissing}>
              <CircleAlert data-icon="inline-start" className="text-warning" />
              {missingText(errors.length)}
            </Button>
          )}
          {generateButton}
        </div>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Eingaben" className="flex flex-col gap-6">
          <ol aria-label="Schritte" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {steps.map((step, index) => {
              const missing = missingIn(step.key);
              const isCurrent = index === stepIndex;
              const done = !isCurrent && missing === 0;
              return (
                <li key={step.key}>
                  <button
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(index)}
                    className={cn(
                      "flex w-full flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                      isCurrent && "border-primary bg-primary/5 hover:bg-primary/5",
                    )}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-6 items-center justify-center rounded-full text-xs",
                          done && "bg-success/15 text-success",
                          isCurrent && "bg-primary text-primary-foreground",
                          !done && !isCurrent && "bg-secondary",
                        )}
                      >
                        {done ? <Check className="size-3.5" /> : index + 1}
                      </span>
                      {step.label}
                    </span>
                    <span className={cn("text-xs", missing > 0 ? "text-warning" : "text-muted-foreground")}>
                      {missing > 0 ? missingText(missing) : "Vollständig"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <Form
            tagName="div"
            schema={schema}
            uiSchema={akte ? akteUiSchema : uiSchema}
            formData={formData}
            formContext={{ step: current.key }}
            validator={validator}
            templates={templates}
            widgets={widgets}
            extraErrors={toErrorSchema(shown)}
            showErrorList={false}
            onChange={(event) => setFormData(event.formData ?? {})}
            onFocus={(id) => {
              setFocusId(id);
              setPage(id.startsWith(fieldId(pageTwoStep)) ? 2 : 1);
            }}
            onBlur={(id) => {
              if (!touched.has(id)) setTouched((previous) => new Set(previous).add(id));
            }}
          />

          {next ? null : (
            <p className="text-sm text-muted-foreground">
              Nach dem Erzeugen lädst du das PDF herunter oder legst es direkt in der Akte ab. Deine Eingaben stecken im
              PDF, du kannst es später weiterbearbeiten.
            </p>
          )}

          <div className="flex items-center justify-between gap-3 border-t pt-5">
            {stepIndex > 0 ? (
              <Button variant="outline" size="lg" onClick={() => goToStep(stepIndex - 1)}>
                <ChevronLeft data-icon="inline-start" />
                Zurück
              </Button>
            ) : (
              <span />
            )}
            {next ? (
              <Button size="lg" onClick={() => goToStep(stepIndex + 1)}>
                Weiter zu {next.label}
                <ChevronRight data-icon="inline-end" />
              </Button>
            ) : (
              generateButton
            )}
          </div>
        </section>

        <section aria-label="Vorschau" className="flex flex-col gap-3 lg:sticky lg:top-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ToggleGroup
              aria-label="Seite"
              variant="outline"
              size="sm"
              value={[String(page)]}
              onValueChange={(value) => {
                if (value[0]) setPage(value[0] === "2" ? 2 : 1);
              }}
            >
              <ToggleGroupItem value="1">Seite 1</ToggleGroupItem>
              <ToggleGroupItem value="2">Seite 2</ToggleGroupItem>
            </ToggleGroup>
            <Field orientation="horizontal" className="w-auto">
              <Switch id="eingaben-markieren" checked={markAll} onCheckedChange={setMarkAll} />
              <FieldLabel htmlFor="eingaben-markieren">Eingaben markieren</FieldLabel>
            </Field>
          </div>
          <BaugenehmigungPreview data={formData} focusId={focusId} markAll={markAll} page={page} />
        </section>
      </div>
    </main>
  );
}

export function FormularPage() {
  const { templateId } = useParams({ from: "/mock/vorlagen/$templateId" });
  const template = findTemplate(templateId);

  if (template?.id === "baugenehmigung") return <TemplateForm template={template} />;

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            {template ? `${template.name} ist im Mock noch nicht ausgearbeitet` : "Vorlage nicht gefunden"}
          </EmptyTitle>
          <EmptyDescription>Durchklicken lässt sich das Formular bisher nur mit der Baugenehmigung.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          <Link to="/mock/vorlagen/$templateId" params={{ templateId: "baugenehmigung" }} className={buttonVariants()}>
            Baugenehmigung öffnen
          </Link>
          <Link to="/mock" className={buttonVariants({ variant: "outline" })}>
            Alle Vorlagen
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}
