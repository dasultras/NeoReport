import { appBase } from "@/lib/api";

type FormData = Record<string, unknown>;
export type Draft = { source?: FormData; formData: FormData; alterationText?: string; renderId?: string };

const prefix = `${appBase}draft:`;
const signOutKey = `${appBase}sign-out`;
const accountKey = `${appBase}account`;

// INVARIANT: drafts hold personal data; person and last sign-out are part of the key, so no other draft is ever found
function scope(userId?: string) {
  return `${prefix}${localStorage.getItem(signOutKey) ?? ""}:${userId ? `${userId}:` : ""}`;
}

export function draftKey(userId: string, form: unknown): string {
  return scope(userId) + JSON.stringify(form);
}

export function readDraft(key: string): Draft | undefined {
  const saved = sessionStorage.getItem(key);
  return saved ? JSON.parse(saved) : undefined;
}

export function writeDraft(key: string, draft: Draft) {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // WHY: a full storage must not take the open form down
  }
}

export function removeDraft(key: string) {
  sessionStorage.removeItem(key);
}

export function keepDrafts(userId?: string) {
  if (userId) localStorage.setItem(accountKey, userId);
  const own = scope(userId);
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(prefix) && !key.startsWith(own)) sessionStorage.removeItem(key);
  }
}

export function endDrafts() {
  localStorage.setItem(signOutKey, String(Date.now()));
  keepDrafts();
}

// WHY: other tabs and the back/forward cache still show the inputs of whoever was signed in before
window.addEventListener("storage", ({ key }) => {
  if (key === signOutKey || key === accountKey) location.reload();
});
window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted) location.reload();
});
