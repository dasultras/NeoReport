import { Link } from "@tanstack/react-router";
import { CircleAlert, FolderOpen, LogIn, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { DvelopForm } from "@/lib/dvelop";

export const alertAction = "col-start-2 mt-1.5 justify-self-start text-foreground";

export function DvelopBanner({
  form,
  state,
  isVersion,
  relogin,
  reload,
  alterationText,
  onAlterationText,
}: {
  form: DvelopForm;
  state: "expired" | "conflict" | { renderId: string } | undefined;
  isVersion: boolean;
  relogin: string;
  reload: { repoId: string; docId: string };
  alterationText: string;
  onAlterationText: (text: string) => void;
}) {
  if (form.kind === "expired" || state === "expired") {
    return (
      <Alert variant="destructive">
        <LogIn />
        <AlertTitle>d.velop-Sitzung abgelaufen</AlertTitle>
        <AlertDescription>
          Melde dich in d.velop neu an und starte das Dokument noch einmal aus dem Objekt.
        </AlertDescription>
        <a href={relogin} className={buttonVariants({ variant: "outline", size: "sm", className: alertAction })}>
          Neu anmelden
        </a>
      </Alert>
    );
  }
  if (form.kind === "failed") {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>{form.title}</AlertTitle>
        <AlertDescription>{form.description}</AlertDescription>
      </Alert>
    );
  }
  if (state === "conflict") {
    return (
      <Alert variant="destructive">
        <RefreshCw />
        <AlertTitle>Das Dokument wurde inzwischen geändert</AlertTitle>
        <AlertDescription>
          In d.velop gibt es eine neuere Version als die, die du bearbeitest. Lade die aktuelle Fassung und übertrage
          deine Änderungen dort.
        </AlertDescription>
        <Link
          to="/dms/dvelop"
          search={{ ...reload, mode: "edit" }}
          className={buttonVariants({ variant: "outline", size: "sm", className: alertAction })}
        >
          Aktuelle Fassung laden
        </Link>
      </Alert>
    );
  }
  if (state && typeof state === "object") {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Ablage in d.velop prüfen</AlertTitle>
        <AlertDescription>
          NeoReport hat den Vorgang <span className="font-mono break-all">{state.renderId}</span> gesperrt. Prüfe im
          DMS, ob das PDF bereits gespeichert wurde.
        </AlertDescription>
      </Alert>
    );
  }
  const { context, binding, missing } = form;
  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <FolderOpen />
        <AlertTitle>
          {isVersion
            ? `Neue Version von Dokument ${context.objectId}`
            : `Ablage in d.velop als ${binding.targetCategory.name}`}
        </AlertTitle>
        <AlertDescription>
          <p>
            Gestartet aus {context.category.name} <span className="font-mono">{context.objectId}</span>.{" "}
            {isVersion
              ? "Geänderte Angaben übernimmt d.velop in die Eigenschaften des Dokuments."
              : context.isFolder
                ? "NeoReport legt das PDF in dieser Akte ab und übernimmt die Angaben als Eigenschaften."
                : "NeoReport legt das PDF als eigenes Dokument ab und übernimmt die Angaben als Eigenschaften."}
          </p>
          {missing.length > 0 ? (
            <ul className="mt-2 list-disc pl-5">
              {missing.map((entry) => (
                <li key={entry.label}>
                  {entry.label}: {entry.message}
                </li>
              ))}
            </ul>
          ) : null}
        </AlertDescription>
      </Alert>
      {isVersion ? (
        <Field className="max-w-xl">
          <FieldLabel htmlFor="aenderungsgrund">Änderungsgrund</FieldLabel>
          <Input
            id="aenderungsgrund"
            maxLength={255}
            value={alterationText}
            onChange={(event) => onAlterationText(event.target.value)}
          />
          <FieldDescription>Steht in d.velop im Versionsverlauf. Optional.</FieldDescription>
        </Field>
      ) : null}
    </div>
  );
}
