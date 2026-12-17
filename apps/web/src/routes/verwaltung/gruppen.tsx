import { useLoaderData, useRouter } from "@tanstack/react-router";
import type { InferRequestType } from "hono/client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useDocumentTitle } from "@/lib/document-title";

import { AccessView, UsersView } from "./freigaben";

const endpoint = api.api.v1.admin.groups;
type Change = InferRequestType<(typeof endpoint)[":id"]["$post"]>["json"];

export function VerwaltungGruppenPage() {
  const directory = useLoaderData({ from: "/app/verwaltung/gruppen" });
  const { groups, users } = directory;
  const [section, setSection] = useState("Freigaben");
  const router = useRouter();
  const [selected, setSelected] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    let next = Infinity;
    for (const group of groups) {
      for (const entry of group.external) next = Math.min(next, Date.parse(entry.expiresAt));
    }
    if (!Number.isFinite(next)) return;
    const timeout = window.setTimeout(
      () => void router.invalidate(),
      Math.min(2_147_483_647, Math.max(1000, next - Date.now())),
    );
    return () => window.clearTimeout(timeout);
  }, [groups, router]);
  useDocumentTitle("Berechtigungen");
  const current = groups.find((group) => group.id === selected) ?? groups[0];

  async function save(change: Change | { name: string; key: string }) {
    setBusy(true);
    try {
      const response = await ("key" in change
        ? endpoint.$post({ json: change })
        : endpoint[":id"].$post({ param: { id: current!.id }, json: change }));
      if (!response.ok) {
        toast.add({
          type: "error",
          title:
            response.status === 409 ? "Dieser Gruppenschlüssel ist vergeben." : "Eingaben prüfen und erneut versuchen.",
        });
        return;
      }
      const { id } = await response.json();
      await router.invalidate();
      setSelected(id);
      setAdding(false);
    } catch {
      toast.add({ type: "error", title: "Gruppe konnte nicht gespeichert werden." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 tabIndex={-1} ref={heading} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          Berechtigungen
        </h1>
        <div className="flex flex-wrap gap-1">
          {["Freigaben", "Gruppen", "Benutzer"].map((tab) => (
            <Button
              aria-pressed={section === tab}
              key={tab}
              variant={section === tab ? "default" : "ghost"}
              onClick={() => setSection(tab)}
            >
              {tab}
            </Button>
          ))}
        </div>
      </header>
      <div hidden={section !== "Freigaben"}>
        <AccessView directory={directory} />
      </div>
      {section === "Benutzer" && <UsersView directory={directory} />}
      {section === "Gruppen" && (
        <>
          <div className="flex justify-end">
            <Button disabled={busy || adding} onClick={() => setAdding(true)}>
              Gruppe hinzufügen
            </Button>
          </div>
          {adding && (
            <Card>
              <CardContent>
                <form
                  className="grid gap-4 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const fields = new FormData(event.currentTarget);
                    void save({ name: String(fields.get("name")), key: String(fields.get("key")) });
                  }}
                >
                  <Field>
                    <FieldLabel htmlFor="group-name">Gruppenname</FieldLabel>
                    <Input id="group-name" name="name" required maxLength={120} placeholder="Personalabteilung" />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="group-key">Gruppenschlüssel</FieldLabel>
                    <Input
                      id="group-key"
                      name="key"
                      pattern="[a-z0-9][a-z0-9\-]{0,62}"
                      required
                      placeholder="personal"
                    />
                    <p className="text-sm text-muted-foreground">Bleibt für Freigaben unveränderlich.</p>
                  </Field>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy}>
                      Anlegen
                    </Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setAdding(false)}>
                      Abbrechen
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
          {current ? (
            <Card>
              <CardContent className="grid items-start gap-6 lg:grid-cols-[minmax(10rem,1fr)_2fr]">
                <nav aria-label="Lokale Gruppen" className="flex min-w-0 flex-col gap-1">
                  {groups.map((group) => (
                    <Button
                      key={group.id}
                      disabled={busy || adding}
                      variant={group === current ? "secondary" : "ghost"}
                      aria-pressed={group === current}
                      className="h-11 justify-between"
                      onClick={() => {
                        setSelected(group.id);
                        setQuery("");
                      }}
                    >
                      <span className="truncate">{group.name}</span>
                      <span className="text-muted-foreground">
                        {new Set([...group.members, ...group.external.map((e) => e.userId)]).size}
                      </span>
                    </Button>
                  ))}
                </nav>
                <section key={current.id} className="flex min-w-0 flex-col gap-4">
                  <div>
                    <h2 className="text-xl font-semibold wrap-anywhere">{current.name}</h2>
                    <code className="text-sm wrap-anywhere text-muted-foreground">{current.key}</code>
                  </div>
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void save({ name: String(new FormData(event.currentTarget).get("name")) });
                    }}
                  >
                    <Input name="name" aria-label="Neuer Name" defaultValue={current.name} required maxLength={120} />
                    <Button type="submit" variant="outline" disabled={busy || adding}>
                      Umbenennen
                    </Button>
                  </form>
                  <div>
                    <h3 className="font-semibold">Externe Gruppen</h3>
                    <p className="text-sm break-all text-muted-foreground">{directory.oidcIssuer}</p>
                  </div>
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const fields = new FormData(event.currentTarget);
                      void save({ addMapping: String(fields.get("external")) });
                    }}
                  >
                    <Input
                      name="external"
                      aria-label="Externe Gruppe"
                      placeholder="Gruppenname aus OIDC"
                      required
                      maxLength={120}
                    />
                    <Button disabled={busy || adding} type="submit" variant="outline">
                      Zuordnen
                    </Button>
                  </form>
                  {current.mappings.map((mapping) => (
                    <div key={JSON.stringify(mapping)} className="flex items-center justify-between gap-2 text-sm">
                      <div className="min-w-0 wrap-anywhere">
                        {mapping.externalGroup}
                        {mapping.issuer !== directory.oidcIssuer && (
                          <p className="text-muted-foreground">Inaktiv · {mapping.issuer}</p>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || adding}
                        aria-label={"Zuordnung " + mapping.externalGroup + " entfernen"}
                        onClick={() => void save({ removeMapping: mapping })}
                      >
                        Entfernen
                      </Button>
                    </div>
                  ))}
                  <h3 className="font-semibold">Manuelle Mitglieder</h3>
                  <Input
                    type="search"
                    aria-label="Benutzer suchen"
                    placeholder="Name oder E-Mail suchen"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <div className="max-h-96 divide-y overflow-auto">
                    {users
                      .filter((user) =>
                        (user.name + " " + user.email).toLowerCase().includes(query.trim().toLowerCase()),
                      )
                      .map((user) => (
                        <label key={user.id} className="flex min-h-11 items-center gap-3 p-2 text-sm">
                          <Checkbox
                            checked={current.members.includes(user.id)}
                            disabled={busy || adding}
                            onCheckedChange={(checked) =>
                              void save(checked ? { addUser: user.id } : { removeUser: user.id })
                            }
                          />
                          <span className="min-w-0 wrap-anywhere">
                            {user.name}
                            {current.external
                              .filter((e) => e.userId === user.id)
                              .map((e) => (
                                <span key={e.externalGroup} className="block text-muted-foreground">
                                  <span>OIDC · {e.externalGroup}</span> · gültig bis{" "}
                                  <time dateTime={e.expiresAt}>{formatDateTime(e.expiresAt)}</time>
                                </span>
                              ))}
                            <span className="block text-muted-foreground">{user.email}</span>
                          </span>
                        </label>
                      ))}
                  </div>
                </section>
              </CardContent>
            </Card>
          ) : (
            !adding && <p>Noch keine lokalen Gruppen.</p>
          )}
        </>
      )}
    </>
  );
}
