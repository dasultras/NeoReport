import { actions, rulePath, type Action, type Grants } from "@neoreport/shared/access";
import { useRouter } from "@tanstack/react-router";
import type { InferRequestType } from "hono/client";
import { Folder, FolderRoot, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import {
  accessRows,
  groupActions,
  membershipSources,
  impact,
  labels,
  setGrant,
  syncPending,
  userActions,
  type Changes,
  type Directory,
  type Row,
} from "@/lib/access";

const endpoint = api.api.v1.admin.access[":repository"];
type Request = InferRequestType<typeof endpoint.$post>["json"];
const views = ["Ordner", "Gruppenmatrix", "Details"] as const;
const actionNames = (list: readonly Action[]) => list.map((a) => labels[a]).join(", ");
function dmsSource(groups: "all" | string[]) {
  return groups === "all" ? "Alle angemeldeten d.velop-Benutzer" : "d.velop · " + groups.join(", ");
}

const matches = (name: string, query: string) => name.toLowerCase().includes(query.trim().toLowerCase());

function PersonRights({ directory, id, rows }: { directory: Directory; id: string; rows: Row[] }) {
  const groups = directory.groups.filter((g) => membershipSources(g, id).length > 0);
  const keys = groups.map((g) => g.key);
  const items = rows.filter((row) => row.template && userActions(row.before.grants, keys).length);
  return (
    <div className="divide-y text-sm">
      {items.length === 0 && <p className="py-2 text-muted-foreground">Keine Vorlagenrechte</p>}
      {items.map((row) => (
        <details key={row.key} className="py-2">
          <summary className="cursor-pointer">
            <strong>{row.template?.title}</strong> · {row.repo.name}
            <span className="block text-muted-foreground">{actionNames(userActions(row.before.grants, keys))}</span>
          </summary>
          <code className="text-xs wrap-anywhere">{row.before.path}</code>
          {groups.map(
            (g) =>
              groupActions(row.before.grants, g.key) && (
                <p key={g.id}>
                  {g.name} · {membershipSources(g, id).join(", ")} ·{" "}
                  {actionNames(groupActions(row.before.grants, g.key)!)}
                </p>
              ),
          )}
        </details>
      ))}
    </div>
  );
}

function DmsAssignment({ directory, userId }: { directory: Directory; userId: string }) {
  const { identities, users, dms } = directory;
  const [subject, setSubject] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  if (!dms || !identities) return null;
  const choice = identities.find((item) => item.id === subject);
  const owner = users.find((user) => user.id === choice?.userId);
  const linked = identities.filter((item) => item.userId === userId);
  const available = identities.filter((item) => item.userId !== userId);
  async function assign() {
    if (!choice || !dms) return;
    setPending(true);
    try {
      const result = await api.api.v1.admin["dms-link"].$post({
        json: { origin: dms.origin, id: choice.id, userId, previousUserId: choice.userId },
      });
      if (!result.ok) throw new Error();
      setSubject("");
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "Zuordnung fehlgeschlagen. Lade die Benutzerliste erneut." });
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-5 grid gap-2 text-sm">
      <h3 className="font-semibold">d.velop · {dms.origin}</h3>
      {linked.map((item) => (
        <p className="break-all" key={item.id}>
          {item.name} · {item.email} · {item.id}
        </p>
      ))}
      {!linked.length && <p className="text-muted-foreground">Keine Zuordnung</p>}
      {available.length > 0 && (
        <NativeSelect
          aria-label="d.velop-Identität"
          value={subject}
          disabled={pending}
          onChange={(event) => setSubject(event.target.value)}
        >
          <option value="">Geprüfte Identität auswählen</option>
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.email} · {item.id}
            </option>
          ))}
        </NativeSelect>
      )}
      {choice && (
        <>
          {choice.userId && (
            <p>
              Die Verbindung zu {owner?.name ?? choice.userId} wird gelöst. Rollen, Gruppen und Dokumenthistorie bleiben
              beim jeweiligen Konto.
            </p>
          )}
          <Button className="w-fit" onClick={assign} disabled={pending}>
            {choice.userId ? "Zuordnung wechseln" : "Identität zuordnen"}
          </Button>
        </>
      )}
    </div>
  );
}

export function UsersView({
  directory,
  assignments,
}: {
  directory: Directory;
  assignments?: { userId: string; oidc: boolean }[];
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const people = directory.users.filter((u) => matches(u.name + " " + u.email, query));
  const user = people.find((u) => u.id === selected) ?? people[0];
  return (
    <Card>
      <CardContent className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <div className="min-w-0 space-y-2">
          <Input
            type="search"
            aria-label="Benutzer suchen"
            placeholder="Benutzer suchen"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {people.map((person) => (
            <Button
              key={person.id}
              className="w-full justify-start"
              variant={user === person ? "secondary" : "ghost"}
              onClick={() => setSelected(person.id)}
            >
              <span className="truncate">{person.name}</span>
            </Button>
          ))}
        </div>
        {user ? (
          <section className="min-w-0">
            <h2 className="font-semibold">{user.name}</h2>
            <p className="text-sm break-all text-muted-foreground">{user.email}</p>
            {assignments?.some((a) => a.userId === user.id && a.oidc) && (
              <DmsAssignment key={user.id} userId={user.id} directory={directory} />
            )}
            <h3 className="mt-5 font-semibold">Aktive Vorlagenrechte</h3>
            <PersonRights
              directory={directory}
              id={user.id}
              rows={directory.repositories.flatMap((repo) => accessRows(repo, new Map()))}
            />
          </section>
        ) : (
          <p>Keine Treffer</p>
        )}
      </CardContent>
    </Card>
  );
}

export function AccessView({ directory }: { directory: Directory }) {
  const { repositories, groups, users } = directory;
  const router = useRouter();
  const [view, setView] = useState<(typeof views)[number]>("Ordner");
  const [repoId, setRepoId] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [matrix, setMatrix] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState("");
  const [groupKey, setGroupKey] = useState("");
  const [groupQuery, setGroupQuery] = useState("");
  const [personQuery, setPersonQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState(new Map<string, { base: string; changes: Changes }>());
  const projects = repositories.map((repo) => {
    const draft = drafts.get(repo.id);
    const stale = repo.review?.stale || (!!draft && draft.base !== repo.commitSha);
    const changes: Changes = repo.review
      ? new Map(repo.review.changes.map((c) => [c.path, c.grants]))
      : (draft?.changes ?? new Map());
    return { repo, changes, stale, rows: accessRows(repo, stale ? new Map() : changes) };
  });
  const rows = projects.flatMap((p) => p.rows);
  const visible = rows.filter(
    (row) =>
      (!repoId || repoId === row.repo.id) &&
      matches([row.repo.name, row.path, row.template?.title].join(" "), query) &&
      (!filter ||
        (filter === "changed" ? row.changed : filter === (row.own ? "own" : row.after.path ? "inherited" : "missing"))),
  );
  const focused = visible.find((row) => row.key === focus) ?? visible[0];
  const group = groups.find((g) => g.key === groupKey);
  const matrixGroup = matrix || groups[0]?.key;
  const batch = visible.filter((row) => selected.includes(row.key) && !row.repo.review);
  const editable = (row: Row) =>
    !busy && !row.repo.review && (!drafts.has(row.repo.id) || drafts.get(row.repo.id)?.base === row.repo.commitSha);

  function change(targets: Row[], value: (row: Row) => Grants | null) {
    const next = new Map(drafts);
    for (const row of targets) {
      if (!editable(row)) continue;
      const changes = new Map(next.get(row.repo.id)?.changes);
      const grants = value(row);
      if (JSON.stringify(grants) === JSON.stringify(row.original)) changes.delete(row.path);
      else changes.set(row.path, grants);
      if (changes.size) next.set(row.repo.id, { base: row.repo.commitSha, changes });
      else next.delete(row.repo.id);
    }
    setDrafts(next);
  }
  function toggle(targets: Row[], key: string, action: Action, allow: boolean) {
    change(targets, (row) => setGrant(row.after.grants, key, action, allow));
  }
  function reset(id: string) {
    const next = new Map(drafts);
    next.delete(id);
    setDrafts(next);
  }
  async function send(repository: string, json: Request) {
    setBusy(true);
    try {
      const response = await endpoint.$post({ param: { repository }, json });
      if (!response.ok) {
        toast.add({
          type: "error",
          title:
            response.status === 409
              ? "Stand geändert. Bitte neu prüfen."
              : response.status === 403
                ? "Eine zweite Person muss veröffentlichen."
                : "Git-Stand und Schreibzugriff prüfen.",
        });
      } else {
        reset(repository);
        setSelected([]);
        if (response.status === 202) toast.add(syncPending);
        else
          toast.add({
            type: "success",
            title:
              "publish" in json
                ? "Freigaben veröffentlicht"
                : "discard" in json
                  ? "Entwurf verworfen"
                  : "Zur Prüfung eingereicht",
          });
      }
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "Stand konnte nicht geladen werden." });
    } finally {
      setBusy(false);
    }
  }
  function choose(row: Row, key = "") {
    setView("Details");
    setFocus(row.key);
    setGroupKey(key);
    setGroupQuery("");
    setPersonQuery("");
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <NativeSelect
          aria-label="Repository filtern"
          value={repoId}
          onChange={(e) => {
            setRepoId(e.target.value);
            setSelected([]);
          }}
        >
          <option value="">Alle Repositories</option>
          {repositories.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.id}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Regel filtern"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setSelected([]);
          }}
        >
          <option value="">Alle Regeln</option>
          <option value="own">Eigene</option>
          <option value="inherited">Geerbte</option>
          <option value="missing">Ohne Freigabe</option>
          <option value="changed">Geändert</option>
        </NativeSelect>
        <Input
          type="search"
          className="min-w-36 flex-1"
          aria-label="Pfad suchen"
          placeholder="Pfad oder Vorlage suchen"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected([]);
          }}
        />
        {(repoId || filter || query) && (
          <div className="flex items-center gap-2 text-sm">
            {visible.length} Treffer
            <Button
              variant="outline"
              onClick={() => {
                setRepoId("");
                setQuery("");
                setFilter("");
                setSelected([]);
              }}
            >
              Alle anzeigen
            </Button>
          </div>
        )}
      </div>
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-1">
            {views.map((item) => (
              <Button
                key={item}
                variant={view === item ? "default" : "ghost"}
                aria-pressed={view === item}
                onClick={() => setView(item)}
              >
                {item}
              </Button>
            ))}
            {view === "Gruppenmatrix" && (
              <NativeSelect
                className="ml-auto"
                aria-label="Gruppe auswählen"
                value={matrixGroup ?? ""}
                onChange={(e) => setMatrix(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.key}>
                    {g.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
          {view === "Gruppenmatrix" && matrixGroup && batch.length > 0 && (
            <div className="flex flex-wrap items-center gap-5 rounded-lg bg-muted p-3 text-sm">
              {batch.length} ausgewählt
              {actions.map((action) => {
                const count = batch.filter((r) => groupActions(r.after.grants, matrixGroup)?.includes(action)).length;
                return (
                  <label key={action} className="flex items-center gap-2">
                    <Checkbox
                      disabled={busy}
                      checked={count === batch.length}
                      indeterminate={count > 0 && count < batch.length}
                      onCheckedChange={(allow) => toggle(batch, matrixGroup, action, allow)}
                    />
                    {labels[action]}
                  </label>
                );
              })}
              <Button size="sm" variant="outline" onClick={() => change(batch, () => null)}>
                Vererben
              </Button>
            </div>
          )}
          {!visible.length ? (
            <p className="text-sm text-muted-foreground">Keine passenden Ordner</p>
          ) : (
            <div className={view === "Details" ? "grid gap-4 lg:grid-cols-3" : ""}>
              <div className="min-w-0 overflow-auto">
                <div className={view === "Gruppenmatrix" ? "min-w-[36rem]" : ""}>
                  {view === "Gruppenmatrix" && (
                    <div className="grid grid-cols-[1fr_5rem_6rem_8rem] text-center text-xs font-semibold">
                      <span className="text-left">Ordner</span>
                      {actions.map((a) => (
                        <span key={a}>{labels[a]}</span>
                      ))}
                    </div>
                  )}
                  {visible.map((row) => {
                    const name = row.path ? row.key : row.repo.id;
                    const assigned = groups.filter((g) => groupActions(row.after.grants, g.key));
                    const inherited = !row.own && row.after.path !== null;
                    return (
                      <div
                        key={row.key}
                        className={
                          "flex min-h-12 flex-wrap items-center gap-y-1 border-b py-1 text-sm last:border-0 " +
                          (view === "Details" && focused === row ? "bg-muted" : "")
                        }
                      >
                        {view === "Gruppenmatrix" && (
                          <Checkbox
                            className="mx-2"
                            aria-label={name + " auswählen"}
                            disabled={!editable(row)}
                            checked={selected.includes(row.key)}
                            onCheckedChange={(on) =>
                              setSelected(on ? [...selected, row.key] : selected.filter((key) => key !== row.key))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md p-1 text-left hover:bg-muted"
                          title={row.key}
                          style={{ paddingLeft: row.path ? Math.min(row.path.split("/").length, 5) * 14 : 4 }}
                          onClick={() => choose(row)}
                        >
                          {row.path ? (
                            <Folder className="size-4 shrink-0" />
                          ) : (
                            <FolderRoot className="size-4 shrink-0" />
                          )}
                          <span className="min-w-0 truncate">
                            <span className="font-semibold">
                              {!row.path ? row.repo.name + " · " + row.repo.id : query || filter ? name : row.title}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {row.changed ? "Geändert · " : ""}
                              {row.own ? "Eigene Regel" : row.after.path ? "Von " + row.after.path : "Ohne Freigabe"}
                            </span>
                          </span>
                        </button>
                        {view === "Ordner" && (
                          <div className="flex w-full flex-wrap items-center gap-1 sm:w-3/5">
                            {assigned.slice(0, 3).map((g) => (
                              <DropdownMenu key={g.id}>
                                <DropdownMenuTrigger
                                  disabled={!editable(row)}
                                  aria-label={g.name + " für " + name}
                                  className={
                                    "cursor-pointer rounded-md px-2 py-1 text-left hover:bg-secondary " +
                                    (inherited ? "text-muted-foreground" : "bg-muted")
                                  }
                                >
                                  {g.name}
                                  <span className="block text-xs">
                                    {actionNames(groupActions(row.after.grants, g.key)!)}
                                  </span>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent>
                                  {actions.map((a) => (
                                    <DropdownMenuCheckboxItem
                                      key={a}
                                      closeOnClick={false}
                                      checked={groupActions(row.after.grants, g.key)?.includes(a)}
                                      onCheckedChange={(allow) => toggle([row], g.key, a, allow)}
                                    >
                                      {labels[a]}
                                    </DropdownMenuCheckboxItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ))}
                            {assigned.length > 3 && (
                              <Button variant="ghost" onClick={() => choose(row)}>
                                +{assigned.length - 3} weitere
                              </Button>
                            )}
                            {!assigned.length && <span className="text-muted-foreground">Kein Zugriff</span>}
                            <Button
                              aria-label={"Gruppen für " + name}
                              variant="ghost"
                              size="icon"
                              onClick={() => choose(row)}
                            >
                              <Plus />
                            </Button>
                            {row.own && (
                              <Button
                                disabled={!editable(row)}
                                size="sm"
                                variant="ghost"
                                onClick={() => change([row], () => null)}
                              >
                                Vererben
                              </Button>
                            )}
                          </div>
                        )}
                        {view === "Gruppenmatrix" && matrixGroup && (
                          <div className="grid grid-cols-[5rem_6rem_8rem] justify-items-center">
                            {actions.map((a) => (
                              <Checkbox
                                key={a}
                                aria-label={labels[a] + " für " + name}
                                className={inherited ? "opacity-60" : ""}
                                disabled={!editable(row)}
                                checked={!!groupActions(row.after.grants, matrixGroup)?.includes(a)}
                                onCheckedChange={(allow) => toggle([row], matrixGroup, a, allow)}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              {view === "Details" && focused && (
                <>
                  <section className="min-w-0 space-y-2">
                    <Input
                      type="search"
                      aria-label="Gruppen suchen"
                      placeholder="Gruppen suchen"
                      value={groupQuery}
                      onChange={(e) => setGroupQuery(e.target.value)}
                    />
                    {groups
                      .filter((g) => matches(g.name + " " + g.key, groupQuery))
                      .map((g) => (
                        <div key={g.id} className="border-b pb-2">
                          <Button
                            className="w-full justify-start"
                            variant={g === group ? "secondary" : "ghost"}
                            onClick={() => setGroupKey(g.key)}
                          >
                            {g.name}
                          </Button>
                          <div className="flex flex-wrap gap-x-4 px-2">
                            {actions.map((a) => (
                              <label key={a} className="flex min-h-9 items-center gap-2 text-xs">
                                <Checkbox
                                  disabled={!editable(focused)}
                                  checked={!!groupActions(focused.after.grants, g.key)?.includes(a)}
                                  onCheckedChange={(allow) => toggle([focused], g.key, a, allow)}
                                />
                                {labels[a]}
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    <Button
                      variant="outline"
                      disabled={!editable(focused)}
                      onClick={() => change([focused], () => ({}))}
                    >
                      Niemanden freigeben
                    </Button>
                  </section>
                  <section className="min-w-0 space-y-2">
                    <Input
                      type="search"
                      placeholder="Mitglieder suchen"
                      aria-label="Mitglieder suchen"
                      value={personQuery}
                      onChange={(e) => setPersonQuery(e.target.value)}
                    />
                    {!group && <p className="text-sm text-muted-foreground">Gruppe auswählen</p>}
                    {group?.dmsGroups && (
                      <p className="text-sm wrap-anywhere text-muted-foreground">
                        {dmsSource(group.dmsGroups)} · nur Nutzen mit aktiver Sitzung
                      </p>
                    )}
                    {users
                      .filter(
                        (u) =>
                          group &&
                          membershipSources(group, u.id).length > 0 &&
                          matches(u.name + " " + u.email, personQuery),
                      )
                      .map((u) => (
                        <details key={u.id} className="border-b py-2 text-sm">
                          <summary className="cursor-pointer">
                            {u.name}{" "}
                            <span className="text-muted-foreground">
                              {group && membershipSources(group, u.id).join(", ")}
                            </span>
                          </summary>
                          <PersonRights directory={directory} id={u.id} rows={rows} />
                        </details>
                      ))}
                  </section>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
      {projects
        .filter((p) => p.changes.size)
        .map(({ repo, rows: all, changes, stale }) => {
          const review = repo.review;
          const effects = impact(all, directory);
          const sessionChanges = groups.filter(
            (g) =>
              g.dmsGroups &&
              all.some(
                (row) =>
                  !!groupActions(row.before.grants, g.key)?.includes("use") !==
                  !!groupActions(row.after.grants, g.key)?.includes("use"),
              ),
          );
          return (
            <Card key={repo.id}>
              <CardContent className="space-y-3 text-sm">
                <h2 className="font-semibold">
                  {repo.name} · {review ? "Zur Prüfung" : "Entwurf"} · {changes.size} Änderungen
                </h2>
                {stale ? (
                  <p>Der Ausgangsstand hat sich geändert. Entwurf verwerfen und neu prüfen.</p>
                ) : (
                  <>
                    {all
                      .filter((r) => r.changed)
                      .map((r) => (
                        <div key={r.key}>
                          <code className="wrap-anywhere">{rulePath(r.path)}</code>
                          <p>{r.own ? "Eigene Regel" : "Vererben"}</p>
                          {groups
                            .filter((g) => groupActions(r.before.grants, g.key) || groupActions(r.after.grants, g.key))
                            .map((g) => (
                              <p key={g.id}>
                                {g.name} · {actionNames(groupActions(r.before.grants, g.key) ?? []) || "–"} →{" "}
                                {actionNames(groupActions(r.after.grants, g.key) ?? []) || "–"}
                              </p>
                            ))}
                        </div>
                      ))}
                    {sessionChanges.map((g) => (
                      <p key={g.id}>
                        {g.name} · {dmsSource(g.dmsGroups!)} · Nutzung je Sitzung
                      </p>
                    ))}
                    {!effects.length && !sessionChanges.length && <p>Keine Änderung für aktuelle Mitglieder.</p>}
                    {effects.map(({ row, user, added, lost }) => (
                      <p key={row.key + "/" + user.id}>
                        {row.template?.title} · {user.name} {added.length > 0 && " + " + actionNames(added)}{" "}
                        {lost.length > 0 && " − " + actionNames(lost)}
                      </p>
                    ))}
                  </>
                )}
                {review && (
                  <p>
                    {review.own
                      ? "Wartet auf eine zweite Person"
                      : "Eingereicht von " + (users.find((u) => u.id === review.authorId)?.name ?? review.authorId)}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {!stale && !review && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void send(repo.id, {
                          base: repo.commitSha,
                          changes: [...changes].map(([path, grants]) => ({ path, grants })),
                        })
                      }
                    >
                      Zur Prüfung einreichen
                    </Button>
                  )}
                  {!stale && review && !review.own && (
                    <Button disabled={busy} onClick={() => void send(repo.id, { publish: review.sha })}>
                      Veröffentlichen
                    </Button>
                  )}
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => (review ? void send(repo.id, { discard: review.sha }) : reset(repo.id))}
                  >
                    Entwurf verwerfen
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
    </div>
  );
}
