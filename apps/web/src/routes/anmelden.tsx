import { LogIn } from "lucide-react";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { appBase, authClient } from "@/lib/api";

export function AnmeldenPage() {
  const [failed, setFailed] = useState(false);

  async function signIn() {
    const search = new URLSearchParams(window.location.search);
    const { error } = await authClient.signIn.social({
      provider: "oidc",
      callbackURL: appBase,
      // WHY: Better Auth resumes a pending MCP authorization after sign-in when it gets the signed query back
      ...(search.has("sig") && { oauth_query: search.toString() }),
    });
    setFailed(Boolean(error));
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 p-6">
      <ThemeToggle className="fixed top-4 right-4" />
      <h1 className="text-3xl font-bold tracking-tight">NeoReport</h1>
      {failed ? <p role="alert">Die Anmeldung hat nicht geklappt. Versuch es noch einmal.</p> : null}
      <Button size="lg" onClick={signIn}>
        <LogIn aria-hidden="true" data-icon="inline-start" />
        Mit Single Sign-on anmelden
      </Button>
    </main>
  );
}
