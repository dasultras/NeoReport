export type GeneratedDocument = {
  id: string;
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
    linkError?: string;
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
