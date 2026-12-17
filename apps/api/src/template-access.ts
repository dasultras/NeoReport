import { actions, resolveAccess, type AccessRules, type Action, type Grants } from "@neoreport/shared/access";
import type { AppDatabase } from "@neoreport/shared/db";
import { groupMember, localGroup, member } from "@neoreport/shared/db/schema";
import { eq } from "drizzle-orm";
import { externalMemberships } from "./oidc-groups";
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

export function validateGroups(rules: AccessRules, groups: ReadonlySet<string>): void {
  for (const [path, grants] of rules) {
    for (const key of Object.keys(grants)) {
      if (!groups.has(key)) throw new Error(`Unknown group ${key} in ${path}`);
    }
  }
}

export async function activeGroups(database: Pick<AppDatabase, "select">, userId: string): Promise<Set<string>> {
  const [memberships, external] = await Promise.all([
    database
      .select({ key: localGroup.key })
      .from(groupMember)
      .innerJoin(localGroup, eq(groupMember.groupId, localGroup.id))
      .innerJoin(member, eq(groupMember.userId, member.userId))
      .where(eq(groupMember.userId, userId)),
    externalMemberships(database, userId),
  ]);
  return new Set([...memberships, ...external].map((row) => row.key));
}

export function permitted(repo: TemplateRepo, folder: string, groups: ReadonlySet<string>, action: Action): boolean {
  const { grants } = resolveAccess(repo.access, folder, groups);
  return Object.values(grants).some((allowed) => allowed.includes(action));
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
