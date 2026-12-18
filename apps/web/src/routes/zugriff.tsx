import { useLoaderData } from "@tanstack/react-router";
import { Check, CircleAlert, X } from "lucide-react";
import { useState } from "react";
import { AuthPage, authPrimaryAction } from "@/components/auth-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { appBase } from "@/lib/api";

export function ZugriffPage() {
  const { clientId, clientName } = useLoaderData({ from: "/zugriff" });
  const [decision, setDecision] = useState<boolean>();
  const [failed, setFailed] = useState(false);
  const disabled = !clientId || decision !== undefined;

  async function decide(accept: boolean) {
    setDecision(accept);
    setFailed(false);
    try {
      const response = await fetch(`${appBase}api/auth/oauth2/consent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: window.location.search.slice(1) }),
      });
      if (!response.ok) throw new Error();
      const result: unknown = await response.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("url" in result) ||
        typeof result.url !== "string" ||
        !URL.canParse(result.url)
      ) {
        throw new Error();
      }
      window.location.assign(result.url);
    } catch {
      setFailed(true);
      setDecision(undefined);
    }
  }

  return (
    <AuthPage title="MCP-Zugriff erlauben" heading={`${clientName ?? "Eine Anwendung"} möchte auf NeoReport zugreifen`}>
      <p className="text-muted-foreground">
        Die Anwendung darf Vorlagen lesen, für die du Bearbeitungsrechte hast. Sie kann Vorschauen erstellen und
        Änderungen unter deinem Namen in einem eigenen Git-Branch speichern.
      </p>
      {clientId && (
        <p
          className="rounded-md bg-secondary px-3 py-2.5 font-mono text-sm leading-[1.4] break-all text-muted-foreground"
          translate="no"
        >
          {clientId}
        </p>
      )}
      {(failed || !clientId) && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Das hat nicht geklappt.</AlertTitle>
          <AlertDescription>Starte die Anmeldung in der Anwendung noch einmal.</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          size="lg"
          className={authPrimaryAction}
          disabled={disabled}
          focusableWhenDisabled={decision === true}
          aria-busy={decision === true || undefined}
          onClick={() => decide(true)}
        >
          {decision === true ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <Check aria-hidden="true" data-icon="inline-start" />
          )}
          {decision === true ? "Wird erlaubt…" : "Erlauben"}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={disabled}
          focusableWhenDisabled={decision === false}
          aria-busy={decision === false || undefined}
          onClick={() => decide(false)}
        >
          {decision === false ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <X aria-hidden="true" data-icon="inline-start" />
          )}
          {decision === false ? "Wird abgelehnt…" : "Ablehnen"}
        </Button>
      </div>
    </AuthPage>
  );
}
