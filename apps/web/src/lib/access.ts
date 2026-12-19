import {
  actions,
  oidcMembersKey,
  resolveAccess,
  rulePath,
  type Grants,
  type Action,
  type AccessRules,
} from "@neoreport/shared/access";
import type { InferResponseType } from "hono/client";
import type { api } from "./api";

export const syncPending = {
  type: "info",
  title: "In Git veröffentlicht. Der Abgleich mit NeoReport steht noch aus.",
  timeout: 0,
};

export type Directory = InferResponseType<typeof api.api.v1.admin.groups.$get, 200>;
type Repository = Directory["repositories"][number];
export type Changes = Map<string, Grants | null>;
export const labels = { use: "Nutzen", edit: "Bearbeiten", publish: "Veröffentlichen" } satisfies Record<
  Action,
  string
>;

export function actionNames(list: readonly Action[] = []) {
  return list.map((action) => labels[action]).join(", ") || "–";
}

export function membershipSources(group: Directory["groups"][number], userId: string) {
  const sources = group.members.includes(userId) ? [group.key === oidcMembersKey ? "OIDC" : "Manuell"] : [];
  for (const mapping of group.external) {
    if (mapping.userId === userId) sources.push("OIDC · " + mapping.externalGroup);
  }
  return sources;
}

export function accessRows(repo: Repository, changes: Changes) {
  const active: AccessRules = new Map();
  for (const folder of repo.folders) if (folder.grants) active.set(rulePath(folder.path), folder.grants);
  const draft = new Map(active);
  for (const [path, rule] of changes) {
    if (rule === null) draft.delete(rulePath(path));
    else draft.set(rulePath(path), rule);
  }
  return repo.folders.map((folder) => {
    const { path } = folder;
    const before = resolveAccess(active, path);
    const after = resolveAccess(draft, path);
    const own = after.path === rulePath(path);
    return {
      repo,
      path,
      template: folder.template,
      original: folder.grants,
      before,
      after,
      own,
      changed: changes.has(path),
      title: folder.template?.title || path.split("/").at(-1) || repo.name,
      ancestors: path ? path.split("/").map((_, i, parts) => repo.id + "/" + parts.slice(0, i).join("/")) : [],
      key: repo.id + "/" + path,
    };
  });
}
export type Row = ReturnType<typeof accessRows>[number];

export function groupActions(grants: Grants | null, key: string) {
  return grants && Object.hasOwn(grants, key) ? grants[key] : undefined;
}

export function setGrant(grants: Grants, group: string, action: Action, allow: boolean) {
  const result = { ...grants };
  const current = groupActions(grants, group);
  const selected = actions.filter((item) => (item === action ? allow : current?.includes(item)));
  if (selected.length) result[group] = selected;
  else delete result[group];
  return result;
}

export function userActions(grants: Grants, keys: string[]) {
  return actions.filter((action) => keys.some((key) => groupActions(grants, key)?.includes(action)));
}

function memberships({ groups, users }: Directory) {
  return users.map((user) => ({
    user,
    groups: groups.filter((g) => membershipSources(g, user.id).length > 0),
  }));
}

export function accessPreview(row: Row, directory: Directory) {
  return memberships(directory).map(({ user, groups }) => {
    const keys = groups.map((group) => group.key);
    const before = userActions(row.before.grants, keys);
    const after = userActions(row.after.grants, keys);
    const via: Partial<Record<Action, string[]>> = {};
    for (const action of after) {
      via[action] = groups.filter((g) => groupActions(row.after.grants, g.key)?.includes(action)).map((g) => g.name);
    }
    return { user, before, after, via };
  });
}

export function impact(rows: Row[], directory: Directory) {
  const people = memberships(directory).map(({ user, groups }) => ({ user, keys: groups.map((g) => g.key) }));
  return rows.flatMap((row) => {
    if (!row.template || row.before.grants === row.after.grants) return [];
    return people.flatMap(({ user, keys }) => {
      const before = userActions(row.before.grants, keys);
      const after = userActions(row.after.grants, keys);
      const added = after.filter((a) => !before.includes(a));
      const lost = before.filter((a) => !after.includes(a));
      return added.length || lost.length ? [{ row, user, added, lost }] : [];
    });
  });
}
