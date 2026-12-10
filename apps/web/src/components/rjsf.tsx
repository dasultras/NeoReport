import type {
  BaseInputTemplateProps,
  FieldErrorProps,
  FieldTemplateProps,
  ObjectFieldTemplateProps,
  RegistryWidgetsType,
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
  getUiOptions,
  optionId,
} from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { cn } from "cn";
import { useState } from "react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

export const validator = customizeValidator();

export type FormContext = { step: string };

export function fieldId(path: string): string {
  return `root_${path.replaceAll(".", "_")}`;
}

const messages: Record<string, string> = {
  required: "Diese Angabe fehlt noch.",
  type: "Gib eine Zahl ein, z. B. 1.240,00.",
  format: "Gib ein gültiges Datum ein.",
  minimum: "Der Betrag darf nicht negativ sein.",
};

export function transformErrors(errors: RJSFValidationError[]): RJSFValidationError[] {
  return errors.map((error) => ({ ...error, message: (error.name && messages[error.name]) ?? error.message }));
}

function ObjectFieldTemplate({ title, schema, properties, fieldPathId, registry }: ObjectFieldTemplateProps) {
  const visible = properties.filter((property) => !property.hidden).map((property) => property.content);

  if (fieldPathId.path.length === 0) {
    const { step } = registry.formContext as FormContext;
    return properties.find((property) => property.name === step)?.content ?? null;
  }

  if (fieldPathId.path.length === 1) {
    const titleId = `${fieldPathId.$id}__title`;
    return (
      <section aria-labelledby={titleId} className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h2 id={titleId} className="text-xl font-bold tracking-tight">
            {title}
          </h2>
          {schema.description ? <p className="text-muted-foreground">{schema.description}</p> : null}
        </header>
        <div className="grid gap-5 sm:grid-cols-6">{visible}</div>
      </section>
    );
  }

  return (
    <FieldSet className="col-span-full">
      <FieldLegend>{title}</FieldLegend>
      <div className="grid gap-5 sm:grid-cols-6">{visible}</div>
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
  uiSchema,
}: FieldTemplateProps) {
  if (hidden) return <div className="hidden">{children}</div>;
  if (schema.type === "object") return children;

  const invalid = rawErrors && rawErrors.length > 0 ? "true" : undefined;
  const text = `${label}${required ? " *" : ""}`;
  const { widget } = getUiOptions(uiSchema);

  if (widget === "radio" || widget === "checkboxes") {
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
    <Field data-invalid={invalid} className={cn("col-span-full", classNames)}>
      {displayLabel ? <FieldLabel htmlFor={id}>{text}</FieldLabel> : null}
      {children}
      {rawDescription ? <FieldDescription>{rawDescription}</FieldDescription> : null}
      {errors}
    </Field>
  );
}

function FieldErrorTemplate({ errors, fieldPathId }: FieldErrorProps) {
  if (!errors?.length) return null;
  return <FieldError id={errorId(fieldPathId.$id)}>{errors[0]}</FieldError>;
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

function SelectWidget({
  id,
  htmlName,
  value,
  disabled,
  readonly,
  onBlur,
  onFocus,
  onChange,
  options,
  rawErrors,
}: WidgetProps) {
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

function RadioWidget({ id, value, disabled, readonly, onBlur, onFocus, onChange, options }: WidgetProps) {
  const { enumOptions = [] } = options;
  return (
    <RadioGroup
      id={id}
      value={value ?? null}
      disabled={disabled || readonly}
      aria-describedby={ariaDescribedByIds(id)}
      onValueChange={(next) => onChange(next)}
      onFocus={() => onFocus(id, value)}
      onBlur={() => onBlur(id, value)}
    >
      {enumOptions.map((option, index) => (
        <FieldLabel key={String(option.value)} htmlFor={optionId(id, index)}>
          <Field orientation="horizontal">
            <RadioGroupItem id={optionId(id, index)} value={option.value} />
            <FieldContent>
              <FieldTitle>{option.label}</FieldTitle>
              {option.schema?.description ? <FieldDescription>{option.schema.description}</FieldDescription> : null}
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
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

function parseAmount(text: string): number | undefined {
  const normalized = text.trim().replaceAll(".", "").replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : undefined;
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

export const templates: Partial<TemplatesType> = {
  BaseInputTemplate,
  FieldErrorTemplate,
  FieldTemplate,
  ObjectFieldTemplate,
  DescriptionFieldTemplate: () => null,
  FieldHelpTemplate: () => null,
  TitleFieldTemplate: () => null,
};

export const widgets: RegistryWidgetsType = {
  SelectWidget,
  RadioWidget,
  CheckboxesWidget,
  TextareaWidget,
  currency: CurrencyWidget,
};
