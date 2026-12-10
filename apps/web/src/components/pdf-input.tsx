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

export function PdfDropzone({ onPdf }: { onPdf: (file: File) => void }) {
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
        acceptPdf(event.dataTransfer.files[0], onPdf);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center gap-2.5 rounded-xl border-2 border-dashed p-7 text-center transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        dragging ? "border-primary bg-primary/5" : "border-input/40 hover:border-primary/60",
      )}
    >
      <PdfInput onPdf={onPdf} />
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
