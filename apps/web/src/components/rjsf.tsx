import type {
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  BaseInputTemplateProps,
  FieldErrorProps,
  FieldTemplateProps,
  ObjectFieldTemplateProps,
  RegistryWidgetsType,
  RJSFSchema,
  RJSFValidationError,
  TemplatesType,
  WidgetProps,
} from "@rjsf/utils";
import {
  ariaDescribedByIds,
  enumOptionsIndexForValue,
  enumOptionsValueForIndex,
  errorId,
  getInputProps,
  optionId,
} from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { isRecord } from "@neoreport/shared/migrate";
import { cn } from "cn";
import { Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

export const validator = customizeValidator();

export type ActiveField = { path: string; required: boolean };
export type FormContext = { step: string; focus: (field: ActiveField) => void };

export function fieldPath(error: RJSFValidationError): string {
  return error.property?.replace(/^\./, "") ?? "";
}

export function fieldId(path: string): string {
  return `root_${path.replaceAll(".", "_")}`;
}

const checkValue = "Prüf diese Angabe.";
const checkFormat = "Prüf das Format dieser Angabe.";
const formats: Record<string, string> = {
  date: "Gib ein gültiges Datum ein.",
  email: "Gib eine gültige E-Mail-Adresse ein.",
  uri: "Gib einen vollständigen Link ein, z. B. https://example.com.",
};

function patternMessage({ title, schemaPath }: RJSFValidationError, root: RJSFSchema): string {
  const node = schemaPath
    ?.split("/")
    .slice(1, -1)
    .reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), root);
  const example = isRecord(node) && Array.isArray(node.examples) ? node.examples[0] : undefined;
  return title && example !== undefined ? `Gib eine gültige ${title} ein, z. B. ${String(example)}.` : checkFormat;
}

const types: Record<string, string> = {
  string: "Diese Angabe fehlt noch.",
  number: "Gib eine Zahl ein.",
  integer: "Gib eine ganze Zahl ein.",
  boolean: "Erlaubt ist nur Ja oder Nein (true oder false).",
  array: "Hier gehört eine Liste hin.",
  object: "Hier gehört eine Gruppe von Angaben hin.",
};

function germanMessage(error: RJSFValidationError, root: RJSFSchema): string {
  const { name, params } = error;
  switch (name) {
    case "required":
      return "Diese Angabe fehlt noch.";
    case "type":
      return types[params.type] ?? checkValue;
    case "format":
      return formats[params.format] ?? checkFormat;
    case "enum":
      return `Erlaubt ist nur: ${params.allowedValues.join(", ")}.`;
    case "const":
      return `Erlaubt ist nur: ${params.allowedValue}.`;
    case "minimum":
      return `Der Wert darf nicht kleiner als ${params.limit} sein.`;
    case "maximum":
      return `Der Wert darf nicht größer als ${params.limit} sein.`;
    case "exclusiveMinimum":
      return `Der Wert muss größer als ${params.limit} sein.`;
    case "exclusiveMaximum":
      return `Der Wert muss kleiner als ${params.limit} sein.`;
    case "multipleOf":
      return params.multipleOf === 0.01
        ? "Gib höchstens zwei Nachkommastellen ein."
        : `Der Wert muss ein Vielfaches von ${params.multipleOf} sein.`;
    case "minLength":
      return params.limit === 1 ? "Diese Angabe fehlt noch." : `Mindestens ${params.limit} Zeichen.`;
    case "maxLength":
      return `Höchstens ${params.limit} Zeichen.`;
    case "pattern":
      return patternMessage(error, root);
    case "minItems":
      return params.limit === 1
        ? "Füge mindestens einen Eintrag hinzu."
        : `Füge mindestens ${params.limit} Einträge hinzu.`;
    case "maxItems":
      return `Höchstens ${params.limit} Einträge.`;
    case "uniqueItems":
      return "Jeder Eintrag darf nur einmal vorkommen.";
    case "additionalProperties":
      return `Die Vorlage kennt die Angabe „${params.additionalProperty}“ nicht.`;
    default:
      return checkValue;
  }
}

export function transformErrors(errors: RJSFValidationError[], root: RJSFSchema): RJSFValidationError[] {
  // WHY: a failing if/then also reports the concrete error inside "then", so the wrapper error would count twice
  return errors
    .filter((error) => error.name !== "if")
    .map((error) => ({ ...error, message: germanMessage(error, root) }));
}

function StepSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-4">
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      {children}
    </section>
  );
}

function ObjectFieldTemplate({ title, schema, properties, fieldPathId, registry }: ObjectFieldTemplateProps) {
  const visible = properties.filter((property) => !property.hidden).map((property) => property.content);

  if (fieldPathId.path.length === 0) {
    const { step } = registry.formContext as FormContext;
    return properties.find((property) => property.name === step)?.content ?? null;
  }

  if (fieldPathId.path.length === 1) {
    return (
      <StepSection title={title} description={schema.description}>
        <div className="grid gap-4 sm:grid-cols-6">{visible}</div>
      </StepSection>
    );
  }

  if (typeof fieldPathId.path.at(-1) === "number") return <div className="grid gap-4 sm:grid-cols-6">{visible}</div>;

  return (
    <FieldSet className="col-span-full">
      <FieldLegend>{title}</FieldLegend>
      <div className="grid gap-4 sm:grid-cols-6">{visible}</div>
    </FieldSet>
  );
}

function FieldTemplate({
  id,
  label,
  children,
  errors,
  rawErrors,
  rawDescription,
  required,
  displayLabel,
  hidden,
  classNames,
  schema,
  registry,
  fieldPathId,
}: FieldTemplateProps) {
  if (hidden) return <div className="hidden">{children}</div>;
  const { focus } = registry.formContext as FormContext;
  const multiSelect = schema.type === "array" && registry.schemaUtils.isMultiSelect(schema);
  if (schema.type === "object" || (schema.type === "array" && !multiSelect)) return children;

  const invalid = rawErrors && rawErrors.length > 0 ? "true" : undefined;
  const text = `${label}${required ? " *" : ""}`;

  if (multiSelect) {
    return (
      <FieldSet data-invalid={invalid} className={cn("col-span-full", classNames)}>
        <FieldLegend variant="label">{text}</FieldLegend>
        {rawDescription ? <FieldDescription>{rawDescription}</FieldDescription> : null}
        {children}
        {errors}
      </FieldSet>
    );
  }

  return (
    <Field
      data-invalid={invalid}
      className={cn("col-span-full", classNames)}
      onFocusCapture={() => focus({ path: fieldPathId.path.join("."), required: Boolean(required) })}
    >
      {displayLabel ? (
        <FieldLabel htmlFor={id} className={cn(typeof fieldPathId.path.at(-1) === "number" && "sr-only")}>
          {text}
        </FieldLabel>
      ) : null}
      {children}
      {invalid ? errors : rawDescription ? <FieldDescription>{rawDescription}</FieldDescription> : null}
    </Field>
  );
}

function FieldErrorTemplate({ errors, fieldPathId }: FieldErrorProps) {
  if (!errors?.length) return null;
  return <FieldError id={errorId(fieldPathId.$id)}>{errors[0]}</FieldError>;
}

function ArrayFieldTemplate({
  title,
  schema,
  items,
  canAdd,
  onAddClick,
  fieldPathId,
  disabled,
  readonly,
  rawErrors,
}: ArrayFieldTemplateProps) {
  const content = (
    <>
      <div className="flex flex-col gap-3">{items}</div>
      {rawErrors?.[0] ? <FieldError>{rawErrors[0]}</FieldError> : null}
      {canAdd ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={disabled || readonly}
          onClick={onAddClick}
        >
          <Plus data-icon="inline-start" />
          Hinzufügen
        </Button>
      ) : null}
    </>
  );

  if (fieldPathId.path.length === 1) {
    return (
      <StepSection title={title} description={schema.description}>
        {content}
      </StepSection>
    );
  }

  return (
    <FieldSet data-invalid={rawErrors?.length ? "true" : undefined} className="col-span-full">
      <FieldLegend variant="label">{title}</FieldLegend>
      {schema.description ? <FieldDescription>{schema.description}</FieldDescription> : null}
      {content}
    </FieldSet>
  );
}

function ArrayFieldItemTemplate({ children, buttonsProps, index, schema }: ArrayFieldItemTemplateProps) {
  const { hasRemove, onRemoveItem, disabled, readonly } = buttonsProps;
  const remove = hasRemove ? (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Eintrag ${index + 1} entfernen`}
      title="Entfernen"
      disabled={disabled || readonly}
      onClick={onRemoveItem}
    >
      <Trash2 />
    </Button>
  ) : null;

  if (schema.type === "object") {
    return (
      <div className="flex flex-col gap-4 rounded-lg border p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="font-semibold">Eintrag {index + 1}</span>
          {remove}
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {remove}
    </div>
  );
}

function BaseInputTemplate({
  id,
  htmlName,
  value,
  readonly,
  disabled,
  autofocus,
  placeholder,
  onBlur,
  onFocus,
  onChange,
  options,
  schema,
  rawErrors,
  type,
}: BaseInputTemplateProps) {
  return (
    <Input
      id={id}
      name={htmlName || id}
      value={value ?? ""}
      readOnly={readonly}
      disabled={disabled}
      autoFocus={autofocus}
      placeholder={placeholder}
      {...getInputProps(schema, type, options)}
      aria-invalid={rawErrors?.length ? true : undefined}
      aria-describedby={ariaDescribedByIds(id)}
      onChange={(event) => onChange(event.target.value === "" ? options.emptyValue : event.target.value)}
      onBlur={(event) => onBlur(id, event.target.value)}
      onFocus={(event) => onFocus(id, event.target.value)}
    />
  );
}

function TextareaWidget({
  id,
  htmlName,
  value,
  readonly,
  disabled,
  placeholder,
  onBlur,
  onFocus,
  onChange,
  options,
  rawErrors,
}: WidgetProps) {
  return (
    <Textarea
      id={id}
      name={htmlName || id}
      value={value ?? ""}
      readOnly={readonly}
      disabled={disabled}
      placeholder={placeholder}
      rows={typeof options.rows === "number" ? options.rows : 3}
      aria-invalid={rawErrors?.length ? true : undefined}
      aria-describedby={ariaDescribedByIds(id)}
      onChange={(event) => onChange(event.target.value === "" ? options.emptyValue : event.target.value)}
      onBlur={(event) => onBlur(id, event.target.value)}
      onFocus={(event) => onFocus(id, event.target.value)}
    />
  );
}

function SelectWidget(props: WidgetProps) {
  const { id, htmlName, value, disabled, readonly, onBlur, onFocus, onChange, options, rawErrors, multiple } = props;
  if (multiple) return <CheckboxesWidget {...props} />;
  const { enumOptions = [], emptyValue } = options;
  const index = enumOptionsIndexForValue(value, enumOptions);
  return (
    <NativeSelect
      id={id}
      name={htmlName || id}
      value={typeof index === "string" ? index : ""}
      disabled={disabled || readonly}
      aria-invalid={rawErrors?.length ? true : undefined}
      aria-describedby={ariaDescribedByIds(id)}
      onChange={(event) => onChange(enumOptionsValueForIndex(event.target.value, enumOptions, emptyValue))}
      onBlur={() => onBlur(id, value)}
      onFocus={() => onFocus(id, value)}
    >
      {index === undefined ? <NativeSelectOption value="">Bitte wählen</NativeSelectOption> : null}
      {enumOptions.map((option, optionIndex) => (
        <NativeSelectOption key={String(option.value)} value={String(optionIndex)}>
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

function CheckboxesWidget({ id, value, disabled, readonly, onBlur, onFocus, onChange, options }: WidgetProps) {
  const { enumOptions = [] } = options;
  const selected: unknown[] = Array.isArray(value) ? value : [];

  function toggle(optionValue: unknown, checked: boolean) {
    const next = checked ? [...selected, optionValue] : selected.filter((entry) => entry !== optionValue);
    onChange(enumOptions.map((option) => option.value).filter((entry) => next.includes(entry)));
  }

  return (
    <div
      id={id}
      data-slot="checkbox-group"
      className="flex flex-col gap-3"
      onFocus={() => onFocus(id, value)}
      onBlur={() => onBlur(id, value)}
    >
      {enumOptions.map((option, index) => (
        <FieldLabel key={String(option.value)} htmlFor={optionId(id, index)}>
          <Field orientation="horizontal">
            <Checkbox
              id={optionId(id, index)}
              checked={selected.includes(option.value)}
              disabled={disabled || readonly}
              aria-describedby={ariaDescribedByIds(id)}
              onCheckedChange={(checked) => toggle(option.value, checked)}
            />
            <FieldContent>
              <FieldTitle>{option.label}</FieldTitle>
              {option.schema?.description ? <FieldDescription>{option.schema.description}</FieldDescription> : null}
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </div>
  );
}

const amount = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function parseAmount(text: string): number | undefined {
  const value = text.trim();
  if (/^\d+\.\d{1,2}$/.test(value)) return Number(value);
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value)) return undefined;
  return Number(value.replaceAll(".", "").replace(",", "."));
}

function CurrencyWidget({
  id,
  htmlName,
  value,
  readonly,
  disabled,
  placeholder,
  onBlur,
  onFocus,
  onChange,
  options,
  rawErrors,
}: WidgetProps) {
  const [text, setText] = useState(() => (typeof value === "number" ? amount.format(value) : ""));

  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        name={htmlName || id}
        inputMode="decimal"
        className="font-mono"
        value={text}
        readOnly={readonly}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={rawErrors?.length ? true : undefined}
        aria-describedby={ariaDescribedByIds(id)}
        onChange={(event) => {
          setText(event.target.value);
          if (event.target.value.trim() === "") return onChange(options.emptyValue);
          onChange(parseAmount(event.target.value) ?? event.target.value);
        }}
        onBlur={() => {
          if (typeof value === "number") setText(amount.format(value));
          onBlur(id, value);
        }}
        onFocus={() => onFocus(id, value)}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>€</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}

function CheckboxWidget({ id, value, label, required, disabled, readonly, onBlur, onFocus, onChange }: WidgetProps) {
  return (
    <Field orientation="horizontal">
      <Checkbox
        id={id}
        checked={value === true}
        disabled={disabled || readonly}
        aria-describedby={ariaDescribedByIds(id)}
        onCheckedChange={(checked) => onChange(checked)}
        onFocus={() => onFocus(id, value)}
        onBlur={() => onBlur(id, value)}
      />
      <FieldLabel htmlFor={id}>{`${label}${required ? " *" : ""}`}</FieldLabel>
    </Field>
  );
}

function TextWidget(props: WidgetProps) {
  if (props.schema.contentMediaType === "text/markdown") {
    return <TextareaWidget {...props} options={{ ...props.options, rows: 6 }} />;
  }
  if (props.schema.multipleOf === 0.01) return <CurrencyWidget {...props} />;
  return <BaseInputTemplate {...props} />;
}

export const templates: Partial<TemplatesType> = {
  ArrayFieldItemTemplate,
  ArrayFieldTemplate,
  BaseInputTemplate,
  FieldErrorTemplate,
  FieldTemplate,
  ObjectFieldTemplate,
  DescriptionFieldTemplate: () => null,
  FieldHelpTemplate: () => null,
  TitleFieldTemplate: () => null,
};

export const widgets: RegistryWidgetsType = {
  CheckboxWidget,
  SelectWidget,
  TextWidget,
  TextareaWidget,
};
