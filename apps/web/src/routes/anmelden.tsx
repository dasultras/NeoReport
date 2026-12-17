import { CircleAlert, LogIn } from "lucide-react";
import { useState } from "react";
import { AuthPage, authPrimaryAction } from "@/components/auth-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { appBase, authClient } from "@/lib/api";
import { clientUrl } from "@/lib/dvelop";

export function AnmeldenPage() {
  const [status, setStatus] = useState<"idle" | "pending" | "failed">(() =>
    new URLSearchParams(window.location.search).has("error") ? "failed" : "idle",
  );
  const pending = status === "pending";

  async function signIn() {
    setStatus("pending");
    const errorCallbackURL = new URL(`${appBase}anmelden`, window.location.origin);
    const search = new URLSearchParams(window.location.search);
    search.delete("error");
    search.delete("error_description");
    const folder = search.get("alfrescoFolder");
    const documentId = search.get("alfrescoDocument");
    const repo = search.get("dvelopRepo");
    const doc = search.get("dvelopDoc");
    const callbackURL =
      repo && doc
        ? clientUrl(repo, doc, search.get("mode") === "edit" ? "edit" : "create")
        : documentId && /^[a-f0-9-]{36}$/i.test(documentId)
          ? `${appBase}alfresco/${documentId}`
          : folder
            ? `${appBase}?${new URLSearchParams({ alfrescoFolder: folder })}`
            : appBase;
    if (search.has("sig") || folder || documentId || (repo && doc)) errorCallbackURL.search = search.toString();
    try {
      const { error } = await authClient.signIn.social({
        provider: "oidc",
        callbackURL,
        errorCallbackURL: errorCallbackURL.href,
        // WHY: Better Auth resumes a pending MCP authorization after sign-in when it gets the signed query back
        ...(search.has("sig") && { oauth_query: search.toString() }),
      });
      if (error) setStatus("failed");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <AuthPage title="Anmelden">
      <p className="text-muted-foreground">Melde dich mit dem Konto deiner Organisation an.</p>
      {status === "failed" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Die Anmeldung hat nicht geklappt.</AlertTitle>
          <AlertDescription>Versuch es noch einmal.</AlertDescription>
        </Alert>
      )}
      <Button
        size="lg"
        className={authPrimaryAction}
        disabled={pending}
        focusableWhenDisabled
        aria-busy={pending || undefined}
        onClick={signIn}
      >
        {pending ? <Spinner data-icon="inline-start" /> : <LogIn aria-hidden="true" data-icon="inline-start" />}
        {pending ? "Weiterleitung…" : "Mit Single Sign-on anmelden"}
      </Button>
    </AuthPage>
  );
}
