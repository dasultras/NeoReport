import { isRecord } from "@neoreport/shared/migrate";
import type { RJSFSchema } from "@rjsf/utils";
import { appBase } from "@/lib/api";

type FormData = Record<string, unknown>;
export type Draft = {
  schema: RJSFSchema;
  source?: FormData;
  formData: FormData;
  alterationText?: string;
  renderId?: string;
};

const prefix = `${appBase}draft:`;
const signOutKey = `${appBase}sign-out`;
const accountKey = `${appBase}account`;

// INVARIANT: without the signal between tabs, a draft could outlive its person, so this tab keeps none
let shared = true;

// INVARIANT: drafts hold personal data; person and last sign-out are part of the key, so no other draft is ever found
function scope(userId?: string) {
  return `${prefix}${localStorage.getItem(signOutKey) ?? ""}:${userId ? `${userId}:` : ""}`;
}

export function draftKey(userId: string, form: unknown): string {
  return scope(userId) + JSON.stringify(form);
}

// WHY: JSON leaves out cleared fields, and the restored form would fill them with their default again
const cleared = "\u0000cleared";

function restoreCleared(value: unknown): unknown {
  if (value === cleared) return undefined;
  if (Array.isArray(value)) return value.map(restoreCleared);
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, restoreCleared(child)]))
    : value;
}

export function readDraft(key: string): Draft | undefined {
  const saved = sessionStorage.getItem(key);
  return saved ? (restoreCleared(JSON.parse(saved)) as Draft) : undefined;
}

export function writeDraft(key: string, draft: Draft) {
  if (!shared) return;
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify(draft, (_, value: unknown) => (value === undefined ? cleared : value)),
    );
  } catch {
    // WHY: a full storage must not take the open form down, and an older draft is worse than none
    sessionStorage.removeItem(key);
  }
}

export function removeDraft(key: string, sent?: Pick<Draft, "formData" | "alterationText">) {
  const draft = sent && readDraft(key);
  // WHY: a slow request may finish after the person has reopened and changed the form
  if (
    draft &&
    JSON.stringify([draft.formData, draft.alterationText]) !== JSON.stringify([sent.formData, sent.alterationText])
  )
    return;
  sessionStorage.removeItem(key);
}

// WHY: a full storage still allows removing, which tells the other tabs just as well
function tellTabs(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    localStorage.removeItem(key);
    shared = false;
  }
}

function removeDrafts(kept?: string) {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(prefix) && !(kept && key.startsWith(kept))) sessionStorage.removeItem(key);
  }
}

export function keepDrafts(userId?: string) {
  if (userId) tellTabs(accountKey, userId);
  removeDrafts(shared ? scope(userId) : undefined);
}

export function endDrafts() {
  tellTabs(signOutKey, String(Date.now()));
  removeDrafts();
}

// WHY: other tabs and the back/forward cache still show the inputs of whoever was signed in before
window.addEventListener("storage", ({ key }) => {
  if (key === signOutKey || key === accountKey) location.reload();
});
window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted) location.reload();
});
