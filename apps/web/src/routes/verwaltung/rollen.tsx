import { useRouter } from "@tanstack/react-router";
import type { InferRequestType, InferResponseType } from "hono/client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";

const endpoint = api.api.v1.admin.roles;
type State = InferResponseType<typeof endpoint.$get, 200>;
type Change = InferRequestType<typeof endpoint.$post>["json"];
type Permission = State["roles"][number]["permissions"][number];
const labels: Record<Permission, string> = {
  groups: "Gruppen verwalten",
  repositories: "Repositories und Freigaben",
  audit: "Protokoll lesen",
  batches: "Aufträge verwalten",
  credentials: "API und MCP verwalten",
};
const columns = Object.keys(labels) as Permission[];
const roleNames = new Map([
  ["admin", "Systemadmin"],
  ["member", "Mitglied"],
  ["reader", "Leser"],
  ["group-manager", "Gruppenverwaltung"],
  ["repo-admin", "Repo-Admin"],
]);
const name = (key: string) => roleNames.get(key) ?? key;

export function RolesView({ state, users }: { state: State; users: { id: string; name: string; email: string }[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string>();
  const [key, setKey] = useState("");
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [remove, setRemove] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [user, setUser] = useState("");
  const [selected, setSelected] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const { roles, assignments, revision } = state;
  const eligible = new Set(assignments.filter((a) => a.oidc).map((a) => a.userId));
  const people = users.filter((u) => eligible.has(u.id));
  const current = assignments.find((a) => a.userId === (user || people[0]?.id));
  const assigned = selected ?? current?.roles ?? [];
  const affected = assignments.filter((a) => a.roles.includes(key));
  const existing = roles.some((r) => r.key === key);

  function edit(value?: State["roles"][number]) {
    setEditing(value?.key ?? "");
    setKey(value?.key ?? "");
    setPermissions(value?.permissions ?? []);
    setRemove(false);
    setReplacement("");
  }
  async function save(json: Change) {
    setBusy(true);
    try {
      const response = await endpoint.$post({ json });
      if (!response.ok) {
        toast.add({
          type: "error",
          title:
            response.status === 409
              ? "Rolle geschützt oder Stand geändert. Prüfe die Zuweisung erneut."
              : "Ungültige Rolle.",
        });
      }
      if (response.ok && "assign" in json && json.assign === state.viewerId && !json.roles.includes("admin")) {
        location.reload();
        return;
      }
      if (response.ok || response.status === 409) {
        await router.invalidate();
        setEditing(undefined);
        setSelected(undefined);
      }
    } catch {
      toast.add({ type: "error", title: "Rollen konnten nicht gespeichert werden." });
    } finally {
      setBusy(false);
    }
  }
  function rights(keys: string[]) {
    const result = new Set<string>();
    for (const role of roles)
      if (keys.includes(role.key)) {
        for (const action of role.permissions) result.add(labels[action]);
        if (role.key === "admin") result.add("Rollen und Anmeldung verwalten");
        if (role.key === "member" || role.key === "admin") result.add("Dokumente ablegen");
      }
    return result;
  }
  return (
    <>
      <Card>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Verwaltungsrollen</h2>
            <Button disabled={busy} onClick={() => edit()}>
              Rolle hinzufügen
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left">Rolle</th>
                  {columns.map((action) => (
                    <th key={action} className="max-w-28 px-2 py-2 font-medium">
                      {labels[action]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roles.map((role) => (
                  <tr key={role.key} className="border-b last:border-0">
                    <th className="py-2 text-left font-medium">
                      {role.system ? (
                        name(role.key)
                      ) : (
                        <Button variant="link" className="px-0" disabled={busy} onClick={() => edit(role)}>
                          {role.key}
                        </Button>
                      )}
                    </th>
                    {columns.map((action) => (
                      <td key={action} className="text-center">
                        {role.permissions.includes(action) ? (
                          <span className="font-bold text-primary">✓</span>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            Nur Systemadmins verwalten Rollen und Anmeldung. Vorlagenrechte vergibst du unter „Freigaben“.
          </p>
          {editing !== undefined && (
            <fieldset disabled={busy} className="grid min-w-0 gap-4 border-t pt-4">
              {editing ? (
                <h3 className="font-semibold">
                  {remove ? "Rolle löschen · " : "Rolle bearbeiten · "}
                  {editing}
                </h3>
              ) : (
                <Input
                  aria-label="Rollenschlüssel"
                  placeholder="Rollenschlüssel"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              )}
              {remove ? (
                <>
                  {affected.length > 0 && (
                    <>
                      <NativeSelect
                        aria-label="Ersatzrolle"
                        value={replacement}
                        onChange={(e) => setReplacement(e.target.value)}
                      >
                        <option value="">Ersatzrolle auswählen</option>
                        {roles
                          .filter((r) => r.key !== key)
                          .map((r) => (
                            <option key={r.key} value={r.key}>
                              {name(r.key)}
                            </option>
                          ))}
                      </NativeSelect>
                      {affected.map((a) => {
                        const before = rights(a.roles);
                        const after = rights(a.roles.map((r) => (r === key ? replacement : r)));
                        const changes = [
                          ...[...after].filter((v) => !before.has(v)).map((v) => "+ " + v),
                          ...[...before].filter((v) => !after.has(v)).map((v) => "− " + v),
                        ];
                        return (
                          <div key={a.userId} className="text-sm">
                            <strong>{users.find((u) => u.id === a.userId)?.name}</strong>
                            {replacement && <p>{changes.join(" · ") || "Keine Änderung der Verwaltungsrechte"}</p>}
                          </div>
                        );
                      })}
                    </>
                  )}
                  <Button
                    className="w-fit"
                    variant="destructive"
                    disabled={!!affected.length && !replacement}
                    onClick={() => save({ revision, remove: key, ...(replacement ? { replacement } : {}) })}
                  >
                    Löschen bestätigen
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap gap-4">
                    {columns.map((action) => (
                      <label key={action} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={permissions.includes(action)}
                          onCheckedChange={(v) =>
                            setPermissions(v ? [...permissions, action] : permissions.filter((p) => p !== action))
                          }
                        />
                        {labels[action]}
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={!permissions.length || !/^[a-z][a-z0-9-]{0,62}$/.test(key) || (!editing && existing)}
                      onClick={() => save({ revision, save: key, permissions })}
                    >
                      Rolle speichern
                    </Button>
                    {editing && (
                      <Button variant="outline" onClick={() => setRemove(true)}>
                        Rolle löschen
                      </Button>
                    )}
                  </div>
                </>
              )}
              <Button className="w-fit" variant="ghost" onClick={() => setEditing(undefined)}>
                Abbrechen
              </Button>
            </fieldset>
          )}
        </CardContent>
      </Card>
      {current && (
        <Card>
          <CardContent className="grid gap-4">
            <h2 className="font-semibold">Rollen zuweisen</h2>
            <NativeSelect
              aria-label="Organisationskonto"
              value={current.userId}
              onChange={(e) => {
                setUser(e.target.value);
                setSelected(undefined);
              }}
            >
              {people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.email}
                </option>
              ))}
            </NativeSelect>
            <div className="flex flex-wrap gap-4">
              {roles.map((r) => (
                <label key={r.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    aria-label={"Rolle " + name(r.key)}
                    checked={assigned.includes(r.key)}
                    onCheckedChange={(v) => setSelected(v ? [...assigned, r.key] : assigned.filter((k) => k !== r.key))}
                  />
                  {name(r.key)}
                </label>
              ))}
            </div>
            <div>
              <Button
                disabled={busy || !selected?.length}
                onClick={() => save({ revision, assign: current.userId, roles: assigned })}
              >
                Zuweisung speichern
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
