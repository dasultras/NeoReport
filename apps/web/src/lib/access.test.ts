import { test, expect } from "bun:test";
import {
  accessPreview,
  accessRows,
  impact,
  membershipSources,
  setGrant,
  userActions,
  type Directory,
  type Changes,
} from "./access";

const repo: Directory["repositories"][number] = {
  id: "hr",
  name: "Personal",
  commitSha: "ab",
  folders: [
    { path: "", grants: { hr: ["use"], lead: ["edit"] } },
    { path: "templates", grants: null },
    { path: "templates/contract", grants: null, template: { id: "contract", title: "Arbeitsvertrag" } },
    { path: "templates/private", grants: {}, template: { id: "other", title: "Intern" } },
  ],
};
const directory: Directory = {
  oidcIssuer: "https://login.example.test",
  repositories: [repo],
  users: [{ id: "jan", name: "Jan", email: "jan@example.test" }],
  groups: ["hr", "lead"].map((key) => ({ id: key, name: key, key, members: ["jan"], external: [], mappings: [] })),
};
test("previews a subtree without double counting a person in two groups", () => {
  const changes: Changes = new Map([["templates", { hr: ["edit", "publish"] }]]);
  const rows = accessRows(repo, changes);
  expect(rows[2]?.after.path).toBe("templates/access.json");
  expect(rows[2]?.before.path).toBe("access.json");
  expect(rows[3]?.after.grants).toEqual({});
  expect(impact(rows, directory)).toMatchObject([{ user: { id: "jan" }, added: ["publish"], lost: ["use"] }]);
});
test("preserves other groups when overriding a rule and restores inheritance on deletion", () => {
  const changes: Changes = new Map([["templates/private", null]]);
  const inherited = accessRows(repo, changes)[3]!.after;
  expect(inherited.path).toBe("access.json");
  expect(setGrant(inherited.grants, "lead", "edit", false)).toEqual({ hr: ["use"] });
  expect(inherited.grants).toEqual({ hr: ["use"], lead: ["edit"] });
});

test("distinguishes a local copy from an inherited rule and follows the current draft when restored", () => {
  const changes: Changes = new Map([["templates", { hr: ["publish"] }]]);
  const inherited = accessRows(repo, changes)[2]!;
  expect(inherited.ancestors).toEqual(["hr/", "hr/templates"]);
  expect(inherited.own).toBe(false);
  changes.set(inherited.path, inherited.after.grants);
  changes.set("templates", {});
  const local = accessRows(repo, changes)[2]!;
  expect(local.own).toBe(true);
  expect(local.after.grants).toEqual({ hr: ["publish"] });
  changes.delete(inherited.path);
  expect(accessRows(repo, changes)[2]!.after).toEqual({ path: "templates/access.json", grants: {} });
});

test("shows all sources but counts overlapping rights only once", () => {
  const row = accessRows(repo, new Map([["templates", { hr: ["edit"], lead: ["edit", "publish"] }]]))[2]!;
  const preview = accessPreview(row, directory);
  expect(preview).toMatchObject([
    {
      user: { id: "jan" },
      before: ["use", "edit"],
      after: ["edit", "publish"],
      via: { edit: ["hr", "lead"], publish: ["lead"] },
    },
  ]);
});

test("counts an external member once even if two mappings or a manual source grant use", () => {
  const external = ["HR", "HR-DE"].map((externalGroup) => ({
    userId: "jan",
    issuer: "https://login.example.test",
    externalGroup,
    expiresAt: "2099-01-01T00:00:00Z",
  }));
  const rows = accessRows(repo, new Map([["templates", { lead: ["edit"] }]]));
  for (const members of [[], ["jan"]]) {
    const groups = directory.groups.map((group) => (group.key === "hr" ? { ...group, members, external } : group));
    expect(impact(rows, { ...directory, groups })).toMatchObject([{ user: { id: "jan" }, lost: ["use"] }]);
  }
});

test("treats a group named constructor like any other group", () => {
  const keys = ["constructor"];
  const empty = accessRows(repo, new Map())[3]!.after.grants;
  expect(userActions(empty, keys)).toEqual([]);
  const grants = setGrant(empty, "constructor", "use", true);
  expect(userActions(grants, keys)).toEqual(["use"]);
  expect(userActions(setGrant(grants, "constructor", "use", false), keys)).toEqual([]);
});

test("labels automatic OIDC membership separately from manual membership", () => {
  const members = { ...directory.groups[0]!, key: "oidc-members" };
  expect(membershipSources(members, "jan")).toEqual(["OIDC"]);
  expect(membershipSources(members, "other")).toEqual([]);
});
