import type { RJSFSchema } from "@rjsf/utils";
import { type LucideIcon, Search } from "lucide-react";
import { api, appBase } from "@/lib/api";
import { dvelopUnreachable } from "@/lib/error-texts";

export type DvelopMode = "create" | "edit";
export type DvelopFailure =
  | { kind: "expired" }
  | { kind: "failed"; title: string; description: string; icon?: LucideIcon; retry?: true };

export const repos = api.api.v1.dms.dvelop[":repoId"];

export function clientUrl(repoId: string, docId: string, mode: DvelopMode): string {
  return `${appBase}api/v1/dms/dvelop/client?${new URLSearchParams({ repoId, docId, mode })}`;
}

// WHY: hono/client puts params into the path unencoded, so ids from the URL could add path segments
export function objectParam(repoId: string, docId = "") {
  return { repoId: encodeURIComponent(repoId), docId: encodeURIComponent(docId) };
}

function failureOf(status: number): DvelopFailure {
  if (status === 401) return { kind: "expired" };
  if (status === 403) {
    return {
      kind: "failed",
      title: "Kein Zugriff",
      description: "Deine d.velop-Gruppen geben dir keinen Zugriff auf NeoReport. Wende dich an die Administration.",
    };
  }
  if (status === 404) {
    return {
      kind: "failed",
      title: "Objekt nicht gefunden",
      description: "Das d.velop-Objekt gibt es nicht (mehr), oder d.velop ist für NeoReport nicht eingerichtet.",
      icon: Search,
    };
  }
  return { kind: "failed", title: "d.velop ist nicht erreichbar", description: dvelopUnreachable, retry: true };
}

export async function loadDvelopContext({ repoId, docId, mode }: { repoId: string; docId: string; mode: DvelopMode }) {
  const param = objectParam(repoId, docId);
  if (mode === "create") {
    const response = await repos.objects[":docId"].templates.$get({ param });
    if (!response.ok) return failureOf(response.status);
    return { kind: "create" as const, ...(await response.json()) };
  }
  const response = await repos.objects[":docId"].envelope.$get({ param });
  if (response.status === 422) {
    return {
      kind: "failed" as const,
      title: "Kein NeoReport-Dokument",
      description:
        "Im PDF dieses Dokuments stecken keine NeoReport-Eingaben. Bearbeiten lassen sich nur PDFs, die NeoReport erzeugt hat.",
    };
  }
  if (!response.ok) return failureOf(response.status);
  const envelope = await response.json();
  const schema = await api.api.v1.templates[":templateRepoId"][":templateId"].schema.$get({
    param: { templateRepoId: envelope.templateRepoId, templateId: envelope.templateId },
  });
  if (schema.status === 404) {
    return {
      kind: "failed" as const,
      title: "Vorlage unbekannt",
      description: `Die Vorlage „${envelope.templateId}“ gibt es im Vorlagen-Repository nicht (mehr).`,
    };
  }
  if (!schema.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
  return { kind: "edit" as const, ...envelope, currentSchema: (await schema.json()) as RJSFSchema };
}

export async function loadDvelopForm(
  templateRepoId: string,
  repoId: string,
  docId: string,
  bindingId: string,
  version?: string,
) {
  const response = await repos.objects[":docId"].prefill.$get({
    param: objectParam(repoId, docId),
    query: { templateRepoId, bindingId, version },
  });
  if (response.status === 422) {
    return {
      kind: "failed" as const,
      title: "Fassung nicht verfügbar",
      description: "Die gewählte d.velop-Version enthält kein PDF mit passender NeoReport-Vorlage.",
    };
  }
  if (!response.ok) return failureOf(response.status);
  const prefill = await response.json();
  const lists = await Promise.all(
    prefill.fields.map(async ({ name, path }) => {
      const values = await repos["valid-values"][":propertyRef"]
        .$post({
          param: { repoId: objectParam(repoId).repoId, propertyRef: encodeURIComponent(name) },
          json: { templateRepoId, bindingId },
        })
        .then((list) => (list.ok ? list.json() : undefined))
        .catch(() => undefined);
      return values?.values ? [[path, values.values] as const] : [];
    }),
  );
  return { kind: "ready" as const, ...prefill, options: Object.fromEntries(lists.flat()) };
}

export type DvelopForm = Awaited<ReturnType<typeof loadDvelopForm>>;
