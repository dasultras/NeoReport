import type { Grants } from "@neoreport/shared/access";
import { useLoaderData, useRouter } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { page } from "@/components/route-fallbacks";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { toast } from "@/components/ui/toast";
import { groupActions, labels, syncPending } from "@/lib/access";
import { api, appBase } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";

const endpoint = api.api.v1["template-reviews"];
type Review = InferResponseType<typeof endpoint.$get, 200>["reviews"][number];

function rights(grants: Grants | null, group: string) {
  return (
    groupActions(grants ?? {}, group)
      ?.map((action) => labels[action])
      .join(", ") || "–"
  );
}

function Submission({ review }: { review: Review }) {
  const { repository, name, sha, stale, own } = review;
  const [pending, setPending] = useState<"publish" | "discard">();
  const router = useRouter();

  async function decide(action: "publish" | "discard") {
    setPending(action);
    try {
      const result = await endpoint[":repository"]
        .$post({
          param: { repository },
          json: action === "publish" ? { publish: sha } : { discard: sha },
        })
        .catch(() => undefined);
      if (result?.status === 202) toast.add(syncPending);
      else if (result?.ok) {
        toast.add({ type: "success", title: action === "publish" ? "Änderungen veröffentlicht" : "Prüfung verworfen" });
      } else {
        toast.add({
          type: "error",
          title:
            result?.status === 409
              ? "Der Stand hat sich geändert. Prüfe die Änderungen erneut."
              : result?.status === 403
                ? "Dir fehlt die Berechtigung für diese Aktion."
                : "Die Aktion ist fehlgeschlagen. Versuch es noch einmal.",
        });
      }
      await router.invalidate();
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section aria-label={name}>
      <Card className="wrap-anywhere">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{name}</h2>
            {stale && <Badge variant="warning">Veraltet</Badge>}
          </div>
          <p className="text-muted-foreground">
            Eingereicht von {review.authorName} · <code>{review.branch}</code> ·{" "}
            <code title={sha}>{sha.slice(0, 7)}</code>
          </p>
        </CardHeader>
        <CardContent className="grid items-start gap-6 lg:grid-cols-[1fr_2fr]">
          <div>
            <h3 className="mb-2 font-semibold">Geänderte Dateien</h3>
            <ul className="space-y-1 font-mono text-xs leading-relaxed">
              {review.paths.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-6">
            {review.templates.map(({ id, title, path, previousPath, before, after }) => {
              const groups = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
              return (
                <div key={id} className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">{title}</h3>
                      <p className="font-mono text-xs leading-relaxed text-muted-foreground">
                        {previousPath && previousPath !== path && <>{previousPath} → </>}
                        {path}
                      </p>
                    </div>
                    {after === null ? (
                      <Badge variant="destructive">Wird gelöscht</Badge>
                    ) : (
                      <a
                        className={buttonVariants({ variant: "outline" })}
                        href={`${appBase}api/v1/template-reviews/${repository}/${sha}/${encodeURIComponent(id)}/preview`}
                        target="_blank"
                        rel="noopener"
                      >
                        Beispiel-PDF öffnen<span className="sr-only"> für {title} in neuem Tab</span>
                        <ExternalLink aria-hidden="true" data-icon="inline-end" />
                      </a>
                    )}
                  </div>
                  {groups.size ? (
                    <table aria-label={"Berechtigungen für " + title} className="w-full table-fixed text-left">
                      <thead className="text-muted-foreground">
                        <tr className="*:pb-2 *:font-medium">
                          <th>Gruppe</th>
                          <th>Vorher</th>
                          <th>Nachher</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from(groups, (key) => (
                          <tr key={key} className="border-t align-top *:py-2 *:pr-2">
                            <th scope="row" className="font-mono font-normal">
                              {key}
                            </th>
                            <td>{rights(before, key)}</td>
                            <td>{rights(after, key)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p>Keine Gruppen berechtigt.</p>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
        <CardFooter className="flex-wrap justify-end gap-3">
          {(stale || own) && (
            <p className="mr-auto text-muted-foreground">
              {stale
                ? "Der Ausgangsstand hat sich geändert. Die Änderungen müssen erneut eingereicht werden."
                : "Eine zweite Person muss deine Änderungen veröffentlichen."}
            </p>
          )}
          <ConfirmButton
            label="Verwerfen"
            title={"Prüfung für „" + name + "“ verwerfen?"}
            description="Die Änderungen werden nicht veröffentlicht. Du entfernst die Einreichung aus der Liste."
            disabled={!!pending}
            pending={pending === "discard" ? "Wird verworfen…" : undefined}
            onConfirm={() => void decide("discard")}
            size="lg"
          />
          {!own && !stale && (
            <Button size="lg" disabled={!!pending} onClick={() => void decide("publish")}>
              {pending === "publish" ? "Wird veröffentlicht…" : "Veröffentlichen"}
            </Button>
          )}
        </CardFooter>
      </Card>
    </section>
  );
}

export function PruefungPage() {
  useDocumentTitle("Vorlagen prüfen");
  const { reviews } = useLoaderData({ from: "/app/pruefung" });
  return (
    <main className={`${page} flex flex-col gap-6`}>
      <h1 className="text-3xl font-bold tracking-[-0.03em]">Vorlagen prüfen</h1>
      {reviews.length ? (
        reviews.map((review) => <Submission key={review.repository + review.sha} review={review} />)
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Keine offenen Prüfungen</EmptyTitle>
            <EmptyDescription>
              Hier siehst du deine Einreichungen und Änderungen, die du veröffentlichen darfst.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </main>
  );
}
