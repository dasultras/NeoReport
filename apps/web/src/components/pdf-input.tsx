import { cn } from "cn";
import { FileUp } from "lucide-react";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

let handedOver: File | undefined;

export function handOverPdf(file: File) {
  handedOver = file;
}

export function handedOverPdf(): File | undefined {
  return handedOver;
}

function acceptPdf(file: File | undefined, onPdf: (file: File) => void) {
  if (!file) return;
  if (file.type !== "application/pdf") {
    toast.add({
      type: "error",
      title: `„${file.name}“ ist kein PDF.`,
      description: "Wähle ein PDF, das mit NeoReport erstellt wurde.",
    });
    return;
  }
  onPdf(file);
}

export function PdfInput({ onPdf }: { onPdf: (file: File) => void }) {
  return (
    <input
      type="file"
      accept="application/pdf"
      className="sr-only"
      onChange={(event) => {
        acceptPdf(event.target.files?.[0], onPdf);
        event.target.value = "";
      }}
    />
  );
}

export function PdfDropzone({
  title,
  description,
  buttonSize = "default",
  onPdf,
}: {
  title: string;
  description: string;
  buttonSize?: "default" | "lg";
  onPdf: (file: File) => void;
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <label
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        // WHY: dragleave also fires when the pointer moves onto a child of the label
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        acceptPdf(event.dataTransfer.files[0], onPdf);
      }}
      className={cn(
        "group flex cursor-pointer flex-col items-center gap-2.5 rounded-lg border-2 border-dashed border-input/40 p-6 text-center has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid",
        dragging && "bg-secondary",
      )}
    >
      <PdfInput onPdf={onPdf} />
      <span
        aria-hidden="true"
        className={cn(
          "flex size-10 items-center justify-center rounded-md text-foreground",
          dragging ? "bg-background" : "bg-secondary",
        )}
      >
        <FileUp className="size-5" />
      </span>
      <strong className="text-sm">{title}</strong>
      <span className="text-sm text-muted-foreground">{description}</span>
      <span
        className={cn(
          buttonVariants({ variant: "outline", size: buttonSize }),
          "group-hover:bg-muted group-active:bg-foreground/10 dark:group-active:bg-foreground/15",
        )}
      >
        PDF auswählen
      </span>
    </label>
  );
}
