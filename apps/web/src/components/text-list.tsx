import { getDefaultRegistry } from "@rjsf/core";
import { ERRORS_KEY, type FieldProps } from "@rjsf/utils";
import { Copy, Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import type { FormContext } from "@/components/rjsf";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";

const ArrayField = getDefaultRegistry().fields.ArrayField!;

export function ListField(props: FieldProps) {
  const { items } = props.schema;
  if (
    !items ||
    typeof items !== "object" ||
    Array.isArray(items) ||
    items.type !== "string" ||
    items.format ||
    items.contentMediaType ||
    items.enum ||
    items.oneOf ||
    items.anyOf ||
    items.const !== undefined
  )
    return <ArrayField {...props} />;
  return <TextList {...props} />;
}

export function focusLine(input: HTMLTextAreaElement, row: number) {
  const start = input.value
    .split("\n")
    .slice(0, row)
    .reduce((sum, line) => sum + line.length + 1, 0);
  input.setSelectionRange(start, start);
  input.focus();
}

function currentLine(input: HTMLTextAreaElement) {
  return input.value.slice(0, input.selectionStart).split("\n").length - 1;
}

function TextList({
  schema,
  name,
  fieldPathId,
  registry,
  formData,
  disabled,
  readonly,
  onChange,
  onBlur,
  errorSchema,
  rawErrors,
}: FieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { focus } = registry.formContext as FormContext;
  const { $id: id, path } = fieldPathId;
  const { minItems = 0, maxItems } = schema;
  const lines: string[] = formData?.length ? formData.map((line: string | undefined) => line ?? "") : [""];
  const full = maxItems !== undefined && lines.length >= maxItems;
  const locked = disabled || readonly;
  const error = maxItems !== undefined && lines.length > maxItems ? `Höchstens ${maxItems} Zeilen.` : rawErrors?.[0];
  const track = (input: HTMLTextAreaElement) =>
    focus({ path: [...path, currentLine(input)].join("."), required: true });

  function change(next: string[], row?: number) {
    onChange(!minItems && next.length === 1 && !next[0] ? [] : next, path);
    if (row === undefined) return;
    requestAnimationFrame(() => {
      const input = ref.current;
      if (!input) return;
      focusLine(input, row);
      track(input);
    });
  }

  function remove(i: number) {
    change(lines.toSpliced(i, 1), Math.min(i, Math.max(0, lines.length - 2)));
  }

  function duplicate(i: number) {
    change(lines.toSpliced(i, 0, lines[i]!), i + 1);
  }

  return (
    <Field className="col-span-full">
      <FieldLabel htmlFor={id} className={path.length === 1 ? "sr-only" : undefined}>
        {schema.title ?? name}
      </FieldLabel>
      {schema.description && <FieldDescription>{schema.description}</FieldDescription>}
      <div className="flex overflow-hidden rounded-lg border border-input bg-[linear-gradient(to_bottom,transparent_calc(100%_-_1px),var(--border)_1px)] bg-size-[100%_2.75rem] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        <textarea
          ref={ref}
          id={id}
          data-lines
          wrap="off"
          rows={lines.length}
          className="min-w-0 flex-1 resize-none bg-transparent px-3 text-base leading-11 outline-none md:text-sm md:leading-11"
          value={lines.join("\n")}
          disabled={disabled}
          readOnly={readonly}
          aria-invalid={Boolean(error || (errorSchema && Object.keys(errorSchema).length))}
          aria-describedby={id + "-errors"}
          onChange={(e) => change(e.target.value.split("\n"))}
          onSelect={(e) => track(e.currentTarget)}
          onFocus={(e) => track(e.currentTarget)}
          onBlur={() => onBlur(id, formData)}
          onCut={(e) => {
            const input = e.currentTarget;
            if (locked || input.selectionStart !== input.selectionEnd) return;
            e.preventDefault();
            const row = currentLine(input);
            e.clipboardData.setData("text/plain", lines[row] + "\n");
            remove(row);
          }}
          onKeyDown={(e) => {
            if (locked || e.nativeEvent.isComposing) return;
            if (e.altKey && e.shiftKey && e.key === "ArrowDown") {
              e.preventDefault();
              if (!full) duplicate(currentLine(e.currentTarget));
            }
          }}
        />
        <div>
          {Array.from(lines.keys(), (i) => (
            <div className="flex h-11 items-center text-muted-foreground" key={i}>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                title="Duplizieren (Alt + Umschalt + ↓)"
                aria-label={`Zeile ${i + 1} duplizieren`}
                disabled={locked || full}
                onClick={() => duplicate(i)}
              >
                <Copy />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                title="Entfernen"
                aria-label={`Zeile ${i + 1} entfernen`}
                disabled={locked || lines.length <= minItems}
                onClick={() => remove(i)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      </div>
      <div id={id + "-errors"} className="empty:hidden">
        {error && <FieldError>{error}</FieldError>}
        {Array.from(lines.keys(), (i) => {
          const message = errorSchema?.[i]?.[ERRORS_KEY]?.[0];
          return (
            message && (
              <FieldError key={i}>
                Zeile {i + 1}: {message}
              </FieldError>
            )
          );
        })}
      </div>
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="outline"
          disabled={locked || full}
          onClick={() => change([...lines, ""], lines.length)}
        >
          <Plus data-icon="inline-start" />
          Zeile hinzufügen
        </Button>
        {maxItems !== undefined && (
          <span className="text-sm text-muted-foreground">
            {lines.length} / {maxItems}
          </span>
        )}
      </div>
    </Field>
  );
}
