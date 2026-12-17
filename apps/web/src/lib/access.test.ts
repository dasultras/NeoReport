import { test, expect } from "bun:test";
import { accessRows, impact, setGrant, type Directory, type Changes } from "./access";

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
  repositories: [repo],
  users: [{ id: "jan", name: "Jan", email: "jan@example.test" }],
  groups: ["hr", "lead"].map((key) => ({ id: key, name: key, key, members: ["jan"], mappings: [] })),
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
