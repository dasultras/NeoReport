import { useNavigate } from "@tanstack/react-router";
import { toast } from "@/components/ui/toast";

export function useOpenPdf() {
  const navigate = useNavigate();
  return (file: File | undefined) => {
    if (!file) return;
    if (file.type !== "application/pdf") {
      toast.add({
        type: "error",
        title: `„${file.name}“ ist kein PDF.`,
        description: "Wähle ein PDF, das mit NeoReport erstellt wurde.",
      });
      return;
    }
    void navigate({ to: "/mock/import", search: { datei: file.name } });
  };
}

export function PdfInput({ onFile }: { onFile: (file: File | undefined) => void }) {
  return (
    <input
      type="file"
      accept="application/pdf"
      className="sr-only"
      onChange={(event) => {
        onFile(event.target.files?.[0]);
        event.target.value = "";
      }}
    />
  );
}
