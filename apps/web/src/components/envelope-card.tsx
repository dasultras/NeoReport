import { cn } from "cn";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const envelopeFiles = [
  { file: "payload.json", text: "Deine Eingaben als strukturierte Daten" },
  { file: "schema.json", text: "Regeln der Eingabemaske" },
  { file: "manifest.json", text: "Vorlage, Commit und Typst-Version" },
];

export function EnvelopeCard({ failed, manifest }: { failed?: boolean; manifest?: unknown }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Im PDF steckt mehr als Text</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {envelopeFiles.map((entry) => (
            <li
              key={entry.file}
              className={cn(
                "flex flex-col gap-0.5 rounded-md px-3 py-2.5",
                failed ? "bg-destructive/5 inset-ring inset-ring-destructive/20" : "bg-secondary",
              )}
            >
              <span className={cn("font-mono text-sm font-semibold", failed && "text-destructive line-through")}>
                {entry.file}
              </span>
              <span className="text-sm text-muted-foreground">{entry.text}</span>
            </li>
          ))}
        </ul>
        {manifest === undefined ? null : (
          <details className="rounded-md px-3 py-2.5 inset-ring inset-ring-border">
            {/* WHY: padding instead of flex keeps the disclosure marker on touch */}
            <summary className="rounded-sm text-sm font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid pointer-coarse:py-3">
              Technische Details
            </summary>
            <pre className="mt-2 overflow-auto rounded-sm bg-secondary p-3 font-mono text-xs leading-[1.6]">
              {JSON.stringify(manifest, null, 2)}
            </pre>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
