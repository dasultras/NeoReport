import {
  actions,
  oidcMembersKey,
  resolveAccess,
  type AccessDecision,
  type AccessRules,
  type Action,
  type Grants,
} from "@neoreport/shared/access";
import type { AppDatabase } from "@neoreport/shared/db";
import { groupMember, localGroup, member } from "@neoreport/shared/db/schema";
import { eq } from "drizzle-orm";
import { externalMemberships, oidcMembers } from "./oidc-groups";
import type { TemplateRepo } from "./templates";
import { lstat } from "node:fs/promises";
import { join, posix } from "node:path";
import type { RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";

export const groupKey = /^[a-z0-9][a-z0-9-]{0,62}$/;
const schema: RJSFSchema = {
  type: "object",
  additionalProperties: false,
  required: ["grants"],
  properties: {
    grants: {
      type: "object",
      propertyNames: { pattern: groupKey.source },
      additionalProperties: {
        type: "array",
        uniqueItems: true,
        minItems: 1,
        items: { type: "string", enum: [...actions] },
      },
    },
  },
};

const validator = customizeValidator();
export const accessFile = /(^|\/)access\.json$/i;

export function validRule(value: unknown): value is { grants: Grants } {
  return validator.validateFormData(value, schema).errors.length === 0;
}

export async function readRule(dir: string, path: string): Promise<Grants> {
  const file = join(dir, path);
  try {
    if (posix.basename(path) !== "access.json" || !(await lstat(file)).isFile()) throw new Error("Invalid file");
    const value: unknown = await Bun.file(file).json();
    if (!validRule(value)) throw new Error("Invalid grants");
    return value.grants;
  } catch (cause) {
    throw new Error(`Invalid access rule in ${path}`, { cause });
  }
}

export async function localGroupKeys(db: Pick<AppDatabase, "select">) {
  const groups = await db.select({ key: localGroup.key }).from(localGroup);
  return new Set([oidcMembersKey, ...groups.map(({ key }) => key)]);
}

export function validateGroups(rules: AccessRules, groups: ReadonlySet<string>): void {
  for (const [path, grants] of rules) {
    for (const key of Object.keys(grants)) {
      if (!groups.has(key)) throw new Error(`Unknown group ${key} in ${path}`);
    }
  }
}

type Source = AccessDecision["sources"][string][number];

export class AccessGroups extends Set<string> {
  readonly sources = new Map<string, Source[]>();
  readonly decisions = new Map<string, AccessDecision>();

  include(key: string, source: Source) {
    this.add(key);
    const list = this.sources.get(key) ?? [];
    if (!list.includes(source)) this.sources.set(key, [...list, source]);
  }
}

export async function activeGroups(
  database: Pick<AppDatabase, "select">,
  userId: string,
  { lock, dmsOnly }: { lock?: boolean; dmsOnly?: boolean } = {},
) {
  const manual = database
    .select({ key: localGroup.key })
    .from(groupMember)
    .innerJoin(localGroup, eq(groupMember.groupId, localGroup.id))
    .innerJoin(member, eq(groupMember.userId, member.userId))
    .where(eq(groupMember.userId, userId));
  const mapped = externalMemberships(database, userId);
  const accounts = oidcMembers(database, userId);
  const [memberships, external, oidc] = await Promise.all([
    lock ? manual.for("share") : manual,
    lock ? mapped.for("share") : mapped,
    dmsOnly ? [] : lock ? accounts.for("share") : accounts,
  ]);
  const groups = new AccessGroups();
  if (oidc.length) groups.include(oidcMembersKey, "oidc");
  for (const { key } of memberships) groups.include(key, "manual");
  for (const { key } of external) groups.include(key, "oidc");
  return groups;
}

function grantedBy(groups: ReadonlySet<string>, key: string, action: Action) {
  if (!groups.has(key)) return [];
  const sources = groups instanceof AccessGroups ? (groups.sources.get(key) ?? []) : ["manual" as const];
  return action === "use" ? sources : sources.filter((source) => source !== "dms");
}

export function hasGrant(repo: TemplateRepo, groups: ReadonlySet<string>, action: Action) {
  return [...repo.access.values()].some((rule) =>
    Object.entries(rule).some(
      ([key, allowed]) => allowed.includes(action) && grantedBy(groups, key, action).length > 0,
    ),
  );
}

export function permitted(
  repo: TemplateRepo,
  folder: string,
  groups: ReadonlySet<string>,
  action: Action,
  scope: "catalog" | "direct" = "direct",
): boolean {
  const { path: rule, grants } = resolveAccess(repo.access, folder, groups);
  const sources: AccessDecision["sources"] = Object.create(null);
  for (const [key, allowed] of Object.entries(grants)) {
    if (!allowed.includes(action)) continue;
    const matches = grantedBy(groups, key, action);
    if (matches.length) sources[key] = matches;
  }
  const granted = Object.keys(sources).length > 0;
  if (groups instanceof AccessGroups) {
    const decision: AccessDecision = {
      repository: repo.source.id,
      commit: repo.commitSha,
      folder: scope === "catalog" ? null : folder,
      rule,
      action,
      sources,
      reason: granted ? "granted" : rule ? "no-grant" : "no-rule",
    };
    groups.decisions.set(JSON.stringify(decision), decision);
  }
  return granted;
}

export function usableTemplate(repo: TemplateRepo | undefined, templateId: string, groups: ReadonlySet<string>) {
  const template = repo?.templates.get(templateId);
  return repo && template && permitted(repo, template.path, groups, "use") ? template : undefined;
}

export function canReadResource(
  repo: TemplateRepo,
  templateId: string,
  path: string,
  groups: ReadonlySet<string>,
): boolean {
  const template = usableTemplate(repo, templateId, groups);
  if (!template || !repo.files.has(path)) return false;
  if (path.startsWith("fonts/") || path.startsWith("packages/")) return true;
  if (!path.startsWith(template.path + "/")) return false;
  for (let dir = posix.dirname(path); dir !== template.path; dir = posix.dirname(dir)) {
    if (repo.access.has(dir + "/access.json") || [...repo.templates.values()].some((t) => t.path === dir)) return false;
  }
  return true;
}
