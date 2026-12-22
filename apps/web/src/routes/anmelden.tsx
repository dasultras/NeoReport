import { CircleAlert, LogIn } from "lucide-react";
import { use, useState } from "react";
import { AuthPage, authPrimaryAction } from "@/components/auth-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, appBase, authClient, me } from "@/lib/api";
import { clientUrl } from "@/lib/dvelop";

const setupKey = appBase + "admin-setup";

export function AnmeldenPage() {
  const [status, setStatus] = useState<"idle" | "pending" | "failed">(() =>
    new URLSearchParams(window.location.search).has("error") ? "failed" : "idle",
  );
  const pending = status === "pending";
  const user = use(me);
  const search = new URLSearchParams(window.location.search);
  const revision = search.get("oidc");
  const [recovery] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("recovery"));
  const [setup] = useState(
    () =>
      new URLSearchParams(location.hash.slice(1)).get("setup") ??
      (search.has("setup") ? sessionStorage.getItem(setupKey) : null),
  );
  const link = recovery || (revision && user?.sessionSource === "oidc");

  if (setup) {
    const signedIn = user?.sessionSource === "oidc";
    async function setupAdmin(token: string) {
      setStatus("pending");
      if (location.hash) history.replaceState(null, "", location.pathname + "?setup");
      try {
        if (!signedIn) {
          sessionStorage.setItem(setupKey, token);
          const { error } = await authClient.signIn.social({
            provider: "oidc",
            callbackURL: appBase + "anmelden?setup",
          });
          if (error) setStatus("failed");
          return;
        }
        sessionStorage.removeItem(setupKey);
        const result = await api.api.v1.admin.setup.$post({ json: { token } });
        if (result.ok) location.replace(appBase + "verwaltung/gruppen");
        else setStatus("failed");
      } catch {
        setStatus("failed");
      }
    }
    return (
      <AuthPage title="Einrichtung" heading="Ersten Admin einrichten">
        <p className="text-muted-foreground">
          {signedIn
            ? `Du gibst ${user.name} (${user.email}) volle Verwaltungsrechte für diese Instanz.`
            : "Melde dich mit dem Organisationskonto an, das NeoReport verwalten soll."}
        </p>
        {status === "failed" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Einrichtung fehlgeschlagen</AlertTitle>
            <AlertDescription>
              Prüfe, ob bereits ein Admin existiert. Andernfalls erstelle einen neuen Link auf dem Server.
            </AlertDescription>
          </Alert>
        )}
        <Button
          size="lg"
          className={authPrimaryAction}
          disabled={status !== "idle"}
          aria-busy={pending || undefined}
          onClick={() => setupAdmin(setup)}
        >
          {pending && <Spinner data-icon="inline-start" />}
          {signedIn ? "Als ersten Admin einrichten" : "Mit Single Sign-on anmelden"}
        </Button>
      </AuthPage>
    );
  }

  if (revision === "linked" || search.get("error") === "oidc_link") {
    const linked = revision === "linked";
    return (
      <AuthPage title="Konto verknüpfen" heading={linked ? "Konto verknüpft" : "Verknüpfung fehlgeschlagen"}>
        <p>
          {linked
            ? "Bis zum Wechsel meldest du dich weiter beim bisherigen Anbieter an."
            : "Prüfe, ob dein Link noch gültig ist und das neue Konto dir gehört."}
        </p>
        <Button onClick={() => location.replace(appBase)}>Zurück zu NeoReport</Button>
      </AuthPage>
    );
  }

  async function signIn() {
    setStatus("pending");
    const errorCallbackURL = new URL(`${appBase}anmelden`, window.location.origin);
    if (link) {
      if (recovery) history.replaceState(null, "", location.pathname);
      try {
        const response = await fetch(appBase + "api/auth/oidc-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(recovery ? { recovery } : { revision }),
        });
        if (!response.ok) throw new Error();
        location.replace((await response.json()).url);
      } catch {
        setStatus("failed");
      }
      return;
    }
    search.delete("error");
    search.delete("error_description");
    const folder = search.get("alfrescoFolder");
    const documentId = search.get("alfrescoDocument");
    const repo = search.get("dvelopRepo");
    const doc = search.get("dvelopDoc");
    const callbackURL = revision
      ? appBase + "anmelden?" + new URLSearchParams({ oidc: revision })
      : repo && doc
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
    <AuthPage
      title="Anmelden"
      heading={recovery ? "Admin-Zugang wiederherstellen" : revision ? "Neues Konto verknüpfen" : undefined}
    >
      <p className="text-muted-foreground">
        {recovery
          ? "Melde dich beim aktiven Anbieter an. Dein neues Konto erhält den bestehenden Admin-Zugang."
          : link
            ? `Du verknüpfst dein neues Konto mit ${user?.name}. Melde dich nur mit deinem eigenen Konto an.`
            : revision
              ? "Melde dich zuerst beim bisherigen Anbieter an."
              : "Melde dich mit dem Konto deiner Organisation an."}
      </p>
      {status === "failed" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Die Anmeldung hat nicht geklappt.</AlertTitle>
          <AlertDescription>
            {recovery
              ? "Fordere einen neuen Einmallink an."
              : link
                ? "Prüfe den Link und den neuen Anbieter."
                : "Versuch es noch einmal."}
          </AlertDescription>
        </Alert>
      )}
      <Button
        size="lg"
        className={authPrimaryAction}
        disabled={pending || Boolean(recovery && status === "failed")}
        focusableWhenDisabled
        aria-busy={pending || undefined}
        onClick={signIn}
      >
        {pending ? <Spinner data-icon="inline-start" /> : <LogIn aria-hidden="true" data-icon="inline-start" />}
        {pending
          ? "Weiterleitung…"
          : recovery
            ? "Admin-Zugang verknüpfen"
            : link
              ? "Beim neuen Anbieter anmelden"
              : "Mit Single Sign-on anmelden"}
      </Button>
    </AuthPage>
  );
}
