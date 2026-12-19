import { actions, rulePath, type Action, type Grants } from "@neoreport/shared/access";
import { useRouter } from "@tanstack/react-router";
import type { InferRequestType } from "hono/client";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  FolderRoot,
  Link2,
  Minus,
  Pencil,
  Plus,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import {
  accessPreview,
  accessRows,
  actionNames,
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
function countPeople(count: number) {
  return count + (count === 1 ? " Person" : " Personen");
}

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
          {groups.map((group) => {
            const granted = groupActions(row.before.grants, group.key);
            if (!granted) return null;
            return (
              <p key={group.id}>
                {group.name} · {membershipSources(group, id).join(", ")} · {actionNames(granted)}
              </p>
            );
          })}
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

function FolderPermissions({
  row,
  rows,
  directory,
  editable,
  change,
  navigate,
  back,
}: {
  row: Row;
  rows: Row[];
  directory: Directory;
  editable: boolean;
  change: (grants: Grants | null) => void;
  navigate: (target: Row, back?: Row) => void;
  back?: Row;
}) {
  const [adding, setAdding] = useState(false);
  const [extras, setExtras] = useState<string[]>([]);
  const [groupQuery, setGroupQuery] = useState("");
  const [expanded, setExpanded] = useState("");
  const [personQuery, setPersonQuery] = useState("");
  const [details, setDetails] = useState<Action[]>(["publish"]);
  const source = rows.findLast((r) => r.own && row.ancestors.includes(r.key));
  const inherited = !row.own && source;
  const OriginIcon = row.own ? Pencil : inherited ? Link2 : Minus;
  const { groups, users } = directory;
  const active = groups.filter(
    (g) =>
      groupActions(row.after.grants, g.key) ||
      (row.own && (groupActions(row.before.grants, g.key) || extras.includes(g.key))),
  );
  const available = groups.filter((g) => !active.includes(g));
  const sessionGroups = active.filter((g) => g.dmsGroups && groupActions(row.after.grants, g.key)?.includes("use"));
  const people = accessPreview(row, directory);
  const affected = people.filter(({ before, after }) => before.join() !== after.join()).length;
  const descendants = rows.filter(
    (r) => r.template && r !== row && r.repo === row.repo && r.after.path === rulePath(row.path),
  );
  const columns = "grid grid-cols-[minmax(0,1fr)_16%_20%_25%] items-center justify-items-center";
  function replaceRule(grants: Grants | null) {
    setExtras([]);
    setAdding(false);
    setExpanded("");
    change(grants);
  }

  return (
    <div className="grid min-w-0 content-start @min-[58rem]:grid-cols-[minmax(0,1fr)_16rem] @min-[58rem]:content-stretch">
      <section className="@container/editor min-w-0 space-y-4 p-4">
        {back && (
          <Button variant="ghost" size="sm" className="max-w-full" onClick={() => navigate(back)}>
            <ArrowLeft />
            <span className="truncate">Zurück zu {back.title}</span>
          </Button>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold wrap-anywhere">
            <Folder className="size-5 shrink-0" />
            {row.title}
          </h2>
          {row.changed && <Badge variant="secondary">{row.repo.review ? "Zur Prüfung" : "Entwurf"}</Badge>}
          {row.own && editable && available.length > 0 && (
            <Button
              className="ml-auto"
              size="sm"
              variant="outline"
              aria-label="Gruppe hinzufügen"
              aria-expanded={adding}
              onClick={() => {
                setAdding(!adding);
                setGroupQuery("");
              }}
            >
              <Plus />
              Gruppe
            </Button>
          )}
        </div>
        <p className="-mt-3 text-xs wrap-anywhere text-muted-foreground">{row.key}</p>
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/60 p-3">
          <div className="flex min-w-44 flex-1 items-start gap-2 wrap-anywhere">
            <OriginIcon className="mt-0.5 size-4 shrink-0" />
            <div>
              <h3 className="font-semibold">
                {row.own ? (
                  "Hier festgelegt"
                ) : inherited ? (
                  <>
                    Geerbt von{" "}
                    <button
                      className="cursor-pointer rounded underline underline-offset-4 focus-visible:outline-ring"
                      aria-label={"Regel in " + source.title + " öffnen"}
                      title={source.key}
                      onClick={() => navigate(source, row)}
                    >
                      {source.title} <ArrowUpRight className="inline size-3.5" />
                    </button>
                  </>
                ) : (
                  "Keine Regel"
                )}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {row.own
                  ? source
                    ? "Änderungen in „" + source.title + "“ werden hier nicht übernommen."
                    : "Gilt für alle Unterordner ohne eigene Regel."
                  : inherited
                    ? "Änderungen dort gelten hier für alle Gruppen."
                    : "Keine Gruppe hat Zugriff."}
              </p>
            </div>
          </div>
          {editable &&
            (row.own ? (
              <Button variant="outline" size="sm" onClick={() => replaceRule(null)}>
                {source ? (
                  <>
                    <Link2 />
                    Wieder erben
                  </>
                ) : (
                  "Regel entfernen"
                )}
              </Button>
            ) : (
              <Button size="sm" onClick={() => replaceRule(row.after.grants)}>
                <Pencil />
                {inherited ? "Hier anpassen" : "Regel erstellen"}
              </Button>
            ))}
        </div>
        {adding && row.own && editable && available.length > 0 && (
          <div className="space-y-1">
            <Input
              type="search"
              autoFocus
              aria-label="Gruppen suchen"
              placeholder="Gruppen suchen"
              value={groupQuery}
              onChange={(e) => setGroupQuery(e.target.value)}
            />
            <div className="max-h-44 overflow-y-auto">
              {available
                .filter((g) => matches(g.name + " " + g.key, groupQuery))
                .map((g) => (
                  <Button
                    className="w-full justify-start"
                    key={g.id}
                    variant="ghost"
                    onClick={() => {
                      setExtras([...extras, g.key]);
                      setAdding(false);
                    }}
                  >
                    <Plus />
                    <span className="truncate">{g.name}</span>
                  </Button>
                ))}
              <p className="hidden py-2 text-muted-foreground only:block">Keine Treffer</p>
            </div>
          </div>
        )}
        <div className="divide-y">
          <div className={columns + " pb-2 text-xs font-medium text-muted-foreground"}>
            <span className="justify-self-start">Gruppe</span>
            {actions.map((action) => (
              <span key={action}>
                <span className="@min-[24rem]/editor:hidden">
                  {action === "use" ? labels.use : action === "edit" ? "Bearb." : "Veröff."}
                </span>
                <span className="hidden @min-[24rem]/editor:inline">{labels[action]}</span>
              </span>
            ))}
          </div>
          {active.map((group) => {
            const members = users.filter((u) => membershipSources(group, u.id).length);
            const open = expanded === group.key;
            return (
              <div key={group.id}>
                <div className={columns + " py-2"}>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-auto w-full justify-start gap-2 px-0 py-1 text-left"
                    aria-label={"Mitglieder von " + group.name}
                    aria-expanded={open}
                    onClick={() => {
                      setExpanded(open ? "" : group.key);
                      setPersonQuery("");
                    }}
                  >
                    <span className="hidden size-7 shrink-0 place-items-center rounded-full bg-muted font-semibold @min-[24rem]/editor:grid">
                      {group.name[0]}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate">{group.name}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {members.length} {members.length === 1 ? "Mitglied" : "Mitglieder"}
                      </span>
                    </span>
                    <ChevronRight className={open ? "rotate-90" : ""} />
                  </Button>
                  {actions.map((action) => {
                    const checked = !!groupActions(row.after.grants, group.key)?.includes(action);
                    const changed = checked !== !!groupActions(row.before.grants, group.key)?.includes(action);
                    return (
                      <Checkbox
                        key={action}
                        aria-label={labels[action] + " für " + group.name}
                        className={cn(
                          "size-5 pointer-coarse:after:-inset-y-3",
                          !row.own &&
                            "disabled:opacity-100 data-checked:border-muted-foreground data-checked:bg-muted-foreground data-checked:text-background dark:data-checked:bg-muted-foreground",
                          changed && "ring-2 ring-primary/40 ring-offset-2 ring-offset-card",
                        )}
                        disabled={!row.own || !editable}
                        checked={checked}
                        onCheckedChange={(allow) => {
                          if (!extras.includes(group.key)) setExtras([...extras, group.key]);
                          setDetails([action]);
                          change(setGrant(row.after.grants, group.key, action, allow));
                        }}
                      />
                    );
                  })}
                </div>
                {open && (
                  <div className="max-h-64 space-y-2 overflow-auto rounded-lg bg-muted/50 p-3 text-xs wrap-anywhere">
                    {group.dmsGroups && <p>{dmsSource(group.dmsGroups)} · nur Nutzen mit aktiver Sitzung</p>}
                    {members.length > 0 && (
                      <Input
                        type="search"
                        placeholder="Mitglieder suchen"
                        aria-label="Mitglieder suchen"
                        value={personQuery}
                        onChange={(e) => setPersonQuery(e.target.value)}
                      />
                    )}
                    {members
                      .filter((u) => matches(u.name + " " + u.email, personQuery))
                      .map((u) => (
                        <details key={u.id}>
                          <summary className="cursor-pointer">
                            {u.name} · {membershipSources(group, u.id).join(", ")}
                          </summary>
                          <h4 className="mt-2 font-semibold">Aktive Vorlagenrechte</h4>
                          <PersonRights directory={directory} id={u.id} rows={rows} />
                        </details>
                      ))}
                    {!members.length && <p>Keine Mitglieder</p>}
                  </div>
                )}
              </div>
            );
          })}
          {!active.length && row.after.path && <p className="py-3 text-muted-foreground">Keine Gruppe hat Zugriff.</p>}
        </div>
        {editable && (
          <div className="flex flex-wrap gap-1">
            {row.own && Object.keys(row.after.grants).length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => replaceRule({})}>
                Niemanden freigeben
              </Button>
            )}
            {row.changed && row.original && (
              <Button variant="ghost" size="sm" onClick={() => replaceRule(row.original)}>
                <Undo2 />
                Änderung hier verwerfen
              </Button>
            )}
          </div>
        )}
      </section>
      <section className="min-w-0 space-y-3 border-t p-4 wrap-anywhere @min-[58rem]:border-t-0 @min-[58rem]:border-l">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex items-center gap-2 font-semibold">
            <Eye className="size-4" />
            Zugriff im Überblick
          </h3>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {affected
              ? countPeople(affected) + " betroffen"
              : countPeople(people.filter((p) => p.after.length).length) + " mit Zugriff"}
          </span>
        </div>
        {row.changed && row.own && !row.original && row.after.grants === source?.after.grants && (
          <p className="text-xs text-muted-foreground">Die eigene Regel übernimmt zunächst alle bisherigen Rechte.</p>
        )}
        {descendants.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Diese Regel gilt auch für {descendants.map((r) => r.title).join(", ")}.
          </p>
        )}
        <div className="divide-y border-t">
          {actions.map((action) => {
            const before = people.filter((p) => p.before.includes(action));
            const after = people.filter((p) => p.after.includes(action));
            const added = after.filter((p) => !p.before.includes(action));
            const lost = before.filter((p) => !p.after.includes(action));
            const open = details.includes(action);
            return (
              <div key={action}>
                <Button
                  className="h-10 w-full justify-start px-0 text-[0.8rem]"
                  variant="ghost"
                  aria-expanded={open}
                  onClick={() => setDetails(open ? details.filter((a) => a !== action) : [...details, action])}
                >
                  <ChevronRight className={open ? "rotate-90" : ""} />
                  {labels[action]}
                  <span className="ml-auto flex items-center gap-1 tabular-nums">
                    {(added.length > 0 || lost.length > 0) && (
                      <>
                        <span className="text-muted-foreground">{before.length}</span>
                        <ArrowRight />
                      </>
                    )}
                    <strong>{after.length}</strong>
                  </span>
                </Button>
                {open && (
                  <div className="max-h-56 space-y-1 overflow-auto pb-3 pl-5 text-xs text-muted-foreground">
                    {added.length > 0 && (
                      <p className="text-success">Neu · {added.map((p) => p.user.name).join(", ")}</p>
                    )}
                    {lost.length > 0 && (
                      <p className="text-destructive">Entfällt · {lost.map((p) => p.user.name).join(", ")}</p>
                    )}
                    {after
                      .filter((p) => p.before.includes(action))
                      .map((p) => (
                        <p key={p.user.id}>
                          <strong className="text-foreground">{p.user.name}</strong> über {p.via[action]?.join(" und ")}
                        </p>
                      ))}
                    {!after.length && !lost.length && !(action === "use" && sessionGroups.length) && (
                      <p>Niemand hat dieses Recht.</p>
                    )}
                    {action === "use" &&
                      sessionGroups.map((g) => (
                        <p key={g.id}>
                          {g.name} · {dmsSource(g.dmsGroups!)} · zusätzlich je Sitzung
                        </p>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function AccessView({ directory }: { directory: Directory }) {
  const { repositories, groups, users } = directory;
  const router = useRouter();
  const [repoId, setRepoId] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState("");
  const [returnKey, setReturnKey] = useState("");
  const [treeOpen, setTreeOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState("");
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
  const visible = rows.filter((row) => {
    if (repoId && repoId !== row.repo.id) return false;
    if (!matches([row.repo.name, row.path, row.template?.title].join(" "), query)) return false;
    if (!filter) return true;
    if (filter === "changed") return row.changed;
    return filter === (row.own ? "own" : row.after.path ? "inherited" : "missing");
  });
  const focused = visible.find((row) => row.key === focus) ?? visible[0];
  const parents = new Set(rows.map((r) => r.ancestors.at(-1)));
  const searching = filter || query;

  function change(row: Row, grants: Grants | null) {
    const next = new Map(drafts);
    const changes = new Map(next.get(row.repo.id)?.changes);
    if (JSON.stringify(grants) === JSON.stringify(row.original)) changes.delete(row.path);
    else changes.set(row.path, grants);
    if (changes.size) next.set(row.repo.id, { base: row.repo.commitSha, changes });
    else next.delete(row.repo.id);
    setDrafts(next);
    setFocus(row.key);
    setFilter("");
    setReviewing("");
  }
  function reset(id: string) {
    const next = new Map(drafts);
    next.delete(id);
    setReviewing("");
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
  function navigate(target: Row, back?: Row) {
    setFocus(target.key);
    setReturnKey(back?.key ?? "");
    setTreeOpen(false);
    setCollapsed(collapsed.filter((key) => !target.ancestors.includes(key)));
    if (!visible.includes(target)) {
      setQuery("");
      setFilter("");
    }
  }
  return (
    <div className="@container flex flex-col gap-4">
      <Card className="grid gap-0 py-0 @min-[40rem]:grid-cols-[14rem_minmax(0,1fr)]">
        <Button
          className="m-3 mb-0 justify-between @min-[40rem]:hidden"
          variant="outline"
          aria-expanded={treeOpen}
          onClick={() => setTreeOpen(!treeOpen)}
        >
          <Folder />
          Ordner wählen
          <ChevronDown />
        </Button>
        <aside
          className={cn(
            "min-w-0 flex-col gap-2 border-b p-3 @min-[40rem]:flex @min-[40rem]:border-r @min-[40rem]:border-b-0",
            treeOpen ? "flex" : "hidden",
          )}
        >
          {repositories.length > 0 && (
            <NativeSelect
              className="w-full"
              aria-label="Repository filtern"
              value={repoId}
              onChange={(e) => setRepoId(e.target.value)}
            >
              <option value="">Alle Repositories</option>
              {repositories.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.id}
                </option>
              ))}
            </NativeSelect>
          )}
          <NativeSelect
            className="w-full"
            aria-label="Regel filtern"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Alle Regeln</option>
            <option value="own">Eigene</option>
            <option value="inherited">Geerbte</option>
            <option value="missing">Ohne Freigabe</option>
            <option value="changed">Geändert</option>
          </NativeSelect>
          <Input
            type="search"
            aria-label="Pfad suchen"
            placeholder="Ordner suchen"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(repoId || filter || query) && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              {visible.length} Treffer
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRepoId("");
                  setQuery("");
                  setFilter("");
                  setCollapsed([]);
                }}
              >
                Alle anzeigen
              </Button>
            </div>
          )}
          <div className="max-h-[55vh] space-y-0.5 overflow-auto p-0.5">
            {visible.map((row) => {
              const branch = !searching && parents.has(row.key);
              const closed = collapsed.includes(row.key);
              if (!searching && row.ancestors.some((key) => collapsed.includes(key))) return null;
              const source =
                focused && !focused.own && row.repo === focused.repo && rulePath(row.path) === focused.after.path;
              const Icon = row.own ? Pencil : row.after.path ? Link2 : Minus;
              return (
                <div
                  key={row.key}
                  className="flex items-center"
                  style={{ paddingLeft: searching ? 0 : Math.min(row.ancestors.length, 4) * 10 }}
                >
                  {branch && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={"Unterordner von " + row.title}
                      aria-expanded={!closed}
                      onClick={() =>
                        setCollapsed(closed ? collapsed.filter((k) => k !== row.key) : [...collapsed, row.key])
                      }
                    >
                      <ChevronRight className={closed ? "" : "rotate-90"} />
                    </Button>
                  )}
                  <Button
                    className={cn(
                      "h-9 min-w-0 flex-1 justify-start gap-1.5 px-2",
                      !branch && !searching && "ml-6 pointer-coarse:ml-11",
                    )}
                    variant={row === focused ? "default" : source ? "secondary" : "ghost"}
                    aria-label={row.key}
                    aria-pressed={row === focused}
                    title={row.key}
                    onClick={() => navigate(row)}
                  >
                    {!row.path && <FolderRoot />}
                    <span className="truncate">{row.title}</span>
                    <span className="ml-auto flex items-center gap-1 text-xs">
                      {row.changed && (
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            row === focused ? "bg-primary-foreground" : "bg-primary",
                          )}
                        />
                      )}
                      {source && "Quelle"}
                      <Icon className="size-3.5" />
                    </span>
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Link2 className="size-3.5" />
              Geerbt
            </span>
            <span className="flex items-center gap-1">
              <Pencil className="size-3.5" />
              Eigene Regel
            </span>
            {rows.some((r) => r.changed) && (
              <span className="flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-primary" />
                Entwurf
              </span>
            )}
          </div>
        </aside>
        {focused ? (
          <FolderPermissions
            key={focused.key}
            row={focused}
            rows={rows}
            directory={directory}
            editable={!busy && !focused.repo.review && !projects.find((p) => p.repo === focused.repo)?.stale}
            change={(grants) => change(focused, grants)}
            navigate={navigate}
            back={rows.find((r) => r.key === returnKey && r.repo === focused.repo && r !== focused)}
          />
        ) : (
          <p className="p-4 text-muted-foreground">{rows.length ? "Keine Treffer" : "Keine Ordner vorhanden"}</p>
        )}
      </Card>
      {projects
        .filter((p) => p.changes.size)
        .map(({ repo, rows: all, changes, stale }) => {
          const review = repo.review;
          const effects = impact(all, directory);
          const showReview = review || reviewing === repo.id;
          const affected = new Set(effects.map((e) => e.user.id)).size;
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
              <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm wrap-anywhere">
                <h2 className="font-semibold">
                  {repo.name} · {review ? "Zur Prüfung" : "Entwurf"} · {changes.size}{" "}
                  {changes.size === 1 ? "Änderung" : "Änderungen"}
                  {!stale && " · " + countPeople(affected) + " betroffen"}
                </h2>
                {stale ? (
                  <p>Der Ausgangsstand hat sich geändert. Entwurf verwerfen und neu prüfen.</p>
                ) : (
                  showReview && (
                    <div className="w-full space-y-3 border-t pt-3">
                      {all
                        .filter((r) => r.changed)
                        .map((r) => (
                          <div key={r.key}>
                            <code className="wrap-anywhere">{rulePath(r.path)}</code>
                            <p>
                              {r.own ? "Eigene Regel" : r.after.path ? "Geerbt von " + r.after.path : "Keine Regel"}
                            </p>
                            {groups
                              .filter(
                                (g) => groupActions(r.before.grants, g.key) || groupActions(r.after.grants, g.key),
                              )
                              .map((g) => (
                                <p key={g.id}>
                                  {g.name} · {actionNames(groupActions(r.before.grants, g.key))} →{" "}
                                  {actionNames(groupActions(r.after.grants, g.key))}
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
                    </div>
                  )
                )}
                {review && (
                  <p className="w-full">
                    {review.own
                      ? "Wartet auf eine zweite Person"
                      : "Eingereicht von " + (users.find((u) => u.id === review.authorId)?.name ?? review.authorId)}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {!stale && !review && (
                    <Button
                      disabled={busy}
                      variant={showReview ? "outline" : "default"}
                      onClick={() => setReviewing(showReview ? "" : repo.id)}
                    >
                      {showReview ? "Zurück" : "Änderungen prüfen"}
                    </Button>
                  )}
                  {!stale && !review && showReview && (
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
