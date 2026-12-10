export type GeneratedDocument = {
  id: string;
  templateId: string;
  title: string;
  fileName: string;
  url: string;
  size: number;
  payload: Record<string, unknown>;
  manifest: unknown;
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
