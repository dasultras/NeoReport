import { use, useState } from "react";
import { AuthPage } from "@/components/auth-page";
import { Button } from "@/components/ui/button";
import { api, appBase, me } from "@/lib/api";
import { clientUrl } from "@/lib/dvelop";

export function VerknuepfenPage() {
  const user = use(me);
  const candidate = user?.dmsLink;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function confirm() {
    if (!candidate) return;
    setPending(true);
    const { origin, id, userId } = candidate;
    const response = await api.api.v1["dms-link"].$post({ json: { origin, id, userId } }).catch(() => undefined);
    if (!response?.ok) {
      setFailed(true);
      setPending(false);
      return;
    }
    const search = new URLSearchParams(location.search);
    const repo = search.get("repoId");
    const doc = search.get("docId");
    location.replace(repo && doc ? clientUrl(repo, doc, search.get("mode") === "edit" ? "edit" : "create") : appBase);
  }
  return (
    <AuthPage title="Konten verknüpfen" heading="d.velop-Konto verknüpfen">
      {!candidate ? (
        <p>Zum Verknüpfen brauchst du zwei aktive Anmeldungen und eine noch offene Zuordnung.</p>
      ) : (
        <>
          <dl className="space-y-3 break-all">
            <div>
              <dt className="text-sm text-muted-foreground">Organisationskonto</dt>
              <dd>
                {user.name} · {user.email}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">d.velop · {candidate.origin}</dt>
              <dd>
                {candidate.name} · {candidate.email}
              </dd>
              <dd className="text-sm text-muted-foreground">ID {candidate.id}</dd>
            </div>
          </dl>
          {candidate.assigned ? (
            <p>
              Dieses d.velop-Konto gehört bereits zu einem anderen lokalen Konto. Nur ein Systemadmin kann die Zuordnung
              ändern.
            </p>
          ) : (
            <>
              <p>
                Bestätige nur, wenn beide Konten dir gehören. Über d.velop kannst du dann die freigegebenen Vorlagen
                deines Organisationskontos nutzen.
              </p>
              {failed && (
                <p role="alert" className="text-destructive">
                  Die Zuordnung konnte nicht gespeichert werden. Öffne die Akte erneut und prüfe beide Anmeldungen.
                </p>
              )}
              <Button size="lg" disabled={pending || failed} onClick={confirm}>
                Beide Konten verknüpfen
              </Button>
            </>
          )}
        </>
      )}
      <a className="text-center text-sm font-medium hover:underline" href={appBase}>
        Zur Vorlagenauswahl
      </a>
    </AuthPage>
  );
}
