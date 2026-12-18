import { isRecord } from "@neoreport/shared/migrate";
import { api, appBase, me } from "@/lib/api";

export type GeneratedDocument = {
  id: string;
  templateRepoId: string;
  templateId: string;
  title: string;
  fileName: string;
  payload: Record<string, unknown>;
  manifest: unknown;
  pdf?: { url: string; size: number };
  dms?: {
    adapter: string;
    objectId: string;
    href?: string;
    repoId?: string;
    renderId?: string;
    versionId?: string;
    linked?: boolean;
    warnings?: { code: string; message: string; label?: string }[];
  };
};

const documents = new Map<string, GeneratedDocument>();

export function saveDocument(document: Omit<GeneratedDocument, "id">): GeneratedDocument {
  const saved = { ...document, id: crypto.randomUUID() };
  documents.set(saved.id, saved);
  return saved;
}

export function findDocument(id: string | undefined): GeneratedDocument | undefined {
  return id === undefined ? undefined : documents.get(id);
}

export async function loadDocument(renderId: string): Promise<GeneratedDocument | "expired" | undefined> {
  const [response, templates, { extractEnvelope }] = await Promise.all([
    api.api.v1.renders[":renderId"].pdf.$get({ param: { renderId } }).catch(() => undefined),
    api.api.v1.templates.$get({ query: {} }).catch(() => undefined),
    import("@neoreport/shared/envelope"),
  ]);
  if (response?.status === 401 && (await me)?.sessionSource === "dvelop") return "expired";
  if (response && !response.ok && response.status < 500) return undefined;
  if (!response?.ok || !templates?.ok) throw new Error("Das PDF konnte nicht geladen werden.");
  const pdf = await response.arrayBuffer();
  const envelope = await extractEnvelope(pdf);
  const templateRepoId = isRecord(envelope?.manifest) ? envelope.manifest.templateRepoId : undefined;
  const templateId = isRecord(envelope?.manifest) ? envelope.manifest.templateId : undefined;
  if (
    !envelope ||
    !isRecord(envelope.payload) ||
    typeof templateRepoId !== "string" ||
    typeof templateId !== "string"
  ) {
    throw new Error("Im PDF fehlen die eingebetteten Eingaben.");
  }
  const fileName = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  return {
    id: renderId,
    templateRepoId,
    templateId,
    title:
      (await templates.json()).find(
        (template) => template.templateRepoId === templateRepoId && template.id === templateId,
      )?.title ?? templateId,
    fileName: fileName ? decodeURIComponent(fileName) : `${templateId}.pdf`,
    payload: envelope.payload,
    manifest: envelope.manifest,
    pdf: { url: `${appBase}api/v1/renders/${renderId}/pdf`, size: pdf.byteLength },
  };
}
