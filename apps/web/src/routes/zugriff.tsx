import { useLoaderData } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { appBase } from "@/lib/api";

export function ZugriffPage() {
  const { clientId, clientName } = useLoaderData({ from: "/zugriff" });
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function decide(accept: boolean) {
    setSubmitting(true);
    setFailed(false);
    try {
      const response = await fetch(`${appBase}api/auth/oauth2/consent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: window.location.search.slice(1) }),
      });
      if (!response.ok) {
        setFailed(true);
        setSubmitting(false);
        return;
      }
      const { url } = (await response.json()) as { url: string };
      window.location.assign(url);
    } catch {
      setFailed(true);
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 p-6">
      <ThemeToggle className="fixed top-4 right-4" />
      <h1 className="text-3xl font-bold tracking-tight">{clientName} möchte auf NeoReport zugreifen</h1>
      <p className="text-muted-foreground">
        Die Anwendung arbeitet dann in deinem Namen: Sie liest Vorlagen, erzeugt Vorschauen und committet Änderungen auf
        eigenen Projekt-Branches mit deinem Namen.
      </p>
      <p className="font-mono text-sm break-all text-muted-foreground">{clientId}</p>
      {failed ? <p role="alert">Das hat nicht geklappt. Starte die Anmeldung in der Anwendung noch einmal.</p> : null}
      <div className="flex gap-3">
        <Button size="lg" disabled={submitting} onClick={() => decide(true)}>
          <Check aria-hidden="true" data-icon="inline-start" />
          Erlauben
        </Button>
        <Button size="lg" variant="outline" disabled={submitting} onClick={() => decide(false)}>
          <X aria-hidden="true" data-icon="inline-start" />
          Ablehnen
        </Button>
      </div>
    </main>
  );
}
