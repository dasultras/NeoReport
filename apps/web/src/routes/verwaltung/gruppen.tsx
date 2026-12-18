import { oidcMembersKey } from "@neoreport/shared/access";
import { useLoaderData, useRouter } from "@tanstack/react-router";
import type { InferRequestType } from "hono/client";
import { use, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { api, me } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useDocumentTitle } from "@/lib/document-title";

import { RolesView } from "./rollen";
import { AccessView, UsersView } from "./freigaben";

const endpoint = api.api.v1.admin.groups;
type Change = InferRequestType<(typeof endpoint)[":id"]["$post"]>["json"];

function DmsSource({
  groups,
  disabled,
  save,
}: {
  groups?: string[] | "all";
  disabled: boolean;
  save: (groups: string[] | "all") => void;
}) {
  const [mode, setMode] = useState(groups === "all" ? "all" : groups?.length ? "groups" : "none");
  const [ids, setIds] = useState(Array.isArray(groups) ? groups.join(", ") : "");
  const groupIds = ids
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const selected = mode === "all" ? "all" : mode === "groups" ? [...new Set(groupIds)] : [];
  const changed = JSON.stringify(selected) !== JSON.stringify(groups ?? []);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save(selected);
      }}
    >
      <h3 className="font-semibold">d.velop-Zugriff</h3>
      <p className="text-sm text-muted-foreground">Gilt nur für „Nutzen“ während einer geprüften d.velop-Sitzung.</p>
      <div className="flex flex-wrap gap-2">
        <NativeSelect
          aria-label="d.velop-Zugriff"
          value={mode}
          disabled={disabled}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="none">Keine Zuordnung</option>
          <option value="groups">Ausgewählte d.velop-Gruppen</option>
          <option value="all">Alle angemeldeten Benutzer dieser Verbindung</option>
        </NativeSelect>
        {mode === "groups" && (
          <Input
            className="min-w-40 flex-1"
            aria-label="d.velop-Gruppen-IDs"
            required
            placeholder="Gruppen-IDs, durch Komma getrennt"
            value={ids}
            disabled={disabled}
            onChange={(e) => setIds(e.target.value)}
          />
        )}
        <Button
          variant="outline"
          type="submit"
          disabled={disabled || !changed || (mode === "groups" && !selected.length)}
        >
          DMS-Zuordnung speichern
        </Button>
      </div>
    </form>
  );
}

export function VerwaltungGruppenPage() {
  const directory = useLoaderData({ from: "/app/verwaltung/gruppen" });
  const { groups, users, dms } = directory;
  const can = use(me)!.permissions;
  const tabs = [
    ...(can.includes("repositories") ? ["Freigaben"] : []),
    ...(can.includes("groups") ? ["Gruppen"] : []),
    "Benutzer",
    ...(directory.roleState ? ["Rollen"] : []),
  ];
  const [section, setSection] = useState(tabs[0]);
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

  const automatic = current?.key === oidcMembersKey;

  async function changeLogin(requireOidc: boolean) {
    if (!dms || dms.locked) return;
    setBusy(true);
    try {
      const result = await api.api.v1.admin["dms-login"].$post({ json: { origin: dms.origin, requireOidc } });
      if (!result.ok) throw new Error();
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "DMS-Anmeldung konnte nicht geändert werden." });
    } finally {
      setBusy(false);
    }
  }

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
          {tabs.map((tab) => (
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
      {section === "Rollen" && directory.roleState && <RolesView state={directory.roleState} users={users} />}
      {can.includes("repositories") && (
        <div hidden={section !== "Freigaben"}>
          <AccessView directory={directory} />
        </div>
      )}
      {section === "Benutzer" && <UsersView directory={directory} assignments={directory.roleState?.assignments} />}
      {section === "Gruppen" && (
        <>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {dms && directory.roleState && (
              <label className="mr-auto flex min-h-11 items-center gap-3 text-sm">
                <Checkbox
                  checked={dms.requireOidc}
                  disabled={busy || dms.locked}
                  onCheckedChange={(checked) => void changeLogin(checked)}
                />
                <span>
                  Zusätzliche OIDC-Anmeldung für d.velop verlangen
                  <span className="block break-all text-muted-foreground">
                    {dms.origin}
                    {dms.locked && " · Durch DVELOP_REQUIRE_OIDC festgelegt"}
                  </span>
                </span>
              </label>
            )}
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
                        {group.dmsGroups && " + DMS"}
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
                    hidden={automatic}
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
                  <div hidden={automatic}>
                    <h3 className="font-semibold">Externe Gruppen</h3>
                    <p className="text-sm break-all text-muted-foreground">{directory.oidcIssuer}</p>
                  </div>
                  <form
                    hidden={automatic}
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
                  {dms && !automatic && (
                    <DmsSource
                      key={JSON.stringify(current.dmsGroups)}
                      groups={current.dmsGroups}
                      disabled={busy || adding}
                      save={(dmsGroups) => void save({ origin: dms.origin, dmsGroups })}
                    />
                  )}
                  {automatic ? (
                    <p className="text-sm text-muted-foreground">
                      Alle Konten beim aktiven OIDC-Anbieter gehören automatisch zu dieser Gruppe.
                    </p>
                  ) : (
                    <h3 className="font-semibold">Manuelle Mitglieder</h3>
                  )}
                  <Input
                    type="search"
                    aria-label="Benutzer suchen"
                    placeholder="Name oder E-Mail suchen"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <div className="max-h-96 divide-y overflow-auto">
                    {users
                      .filter((user) => !automatic || current.members.includes(user.id))
                      .filter((user) =>
                        (user.name + " " + user.email).toLowerCase().includes(query.trim().toLowerCase()),
                      )
                      .map((user) => (
                        <label key={user.id} className="flex min-h-11 items-center gap-3 p-2 text-sm">
                          {!automatic && (
                            <Checkbox
                              checked={current.members.includes(user.id)}
                              disabled={busy || adding}
                              onCheckedChange={(checked) =>
                                void save(checked ? { addUser: user.id } : { removeUser: user.id })
                              }
                            />
                          )}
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
