import { z } from "zod";

export const oidcMembersKey = "oidc-members";
export const actions = ["use", "edit", "publish"] as const;
export type Action = (typeof actions)[number];
export type Grants = Record<string, Action[]>;
export type AccessRules = Map<string, Grants>;

export function rulePath(folder: string): string {
  return folder ? folder + "/access.json" : "access.json";
}

export function resolveAccess(
  rules: AccessRules,
  folder: string,
  groups?: ReadonlySet<string>,
): { path: string | null; grants: Grants } {
  const segments = folder ? folder.split("/") : [];
  if (segments.some((part) => !part || part === "." || part === "..")) return { path: null, grants: {} };
  for (;;) {
    const path = rulePath(segments.join("/"));
    const rule = rules.get(path);
    if (rule) {
      return {
        path,
        grants: groups ? Object.fromEntries(Object.entries(rule).filter(([key]) => groups.has(key))) : rule,
      };
    }
    if (!segments.length) return { path: null, grants: {} };
    segments.pop();
  }
}

export const accessDecision = z.object({
  repository: z.string(),
  commit: z.string(),
  folder: z.string().nullable(),
  rule: z.string().nullable(),
  action: z.enum(actions),
  sources: z.record(z.string(), z.array(z.enum(["manual", "oidc", "dms"]))),
  reason: z.enum(["granted", "no-grant", "no-rule"]),
});
export type AccessDecision = z.infer<typeof accessDecision>;
