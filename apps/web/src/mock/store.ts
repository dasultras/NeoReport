import { prefill, type BaugenehmigungData } from "@/mock/baugenehmigung";
import { akten, type Template } from "@/mock/data";

export type MockDocument = {
  id: string;
  templateId: string;
  fileName: string;
  pages: number;
  sizeKb: number;
  akteId?: string;
  createdAt: string;
  data: BaugenehmigungData;
};

function documentId(templateId: string, aktenzeichen: string | undefined): string {
  return `${templateId}-${(aktenzeichen ?? "ohne-aktenzeichen").toLowerCase()}`;
}

function seedDocuments(): MockDocument[] {
  const akte = akten[0];
  if (!akte) return [];
  const data = prefill(akte);
  return [
    {
      id: documentId("baugenehmigung", akte.aktenzeichen),
      templateId: "baugenehmigung",
      fileName: `Baugenehmigung_${akte.aktenzeichen}.pdf`,
      pages: 2,
      sizeKb: 186,
      akteId: akte.id,
      createdAt: new Date().toISOString(),
      data: {
        ...data,
        vorhaben: { ...data.vorhaben, verfahren: "vereinfacht" },
        entscheidung: { nebenbestimmungen: ["baubeginn", "stellplatz"], gebuehr: 1240 },
      },
    },
  ];
}

const documents = new Map(seedDocuments().map((document) => [document.id, document]));

export function findDocument(id: string | undefined): MockDocument | undefined {
  return id === undefined ? undefined : documents.get(id);
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createDocument(
  template: Template,
  data: BaugenehmigungData,
  akteId: string | undefined,
): Promise<MockDocument> {
  await wait(900);
  const aktenzeichen = data.antragsteller?.aktenzeichen;
  const document: MockDocument = {
    id: documentId(template.id, aktenzeichen),
    templateId: template.id,
    fileName: `${template.name}_${aktenzeichen ?? "Entwurf"}.pdf`,
    pages: 2,
    sizeKb: 186,
    akteId,
    createdAt: new Date().toISOString(),
    data,
  };
  documents.set(document.id, document);
  return document;
}

export type FilingMode = "neu" | "version";

let versionAttempts = 0;

export async function fileDocument(mode: FilingMode): Promise<string> {
  await wait(1100);
  if (mode === "neu") return "D-004 812";
  versionAttempts += 1;
  // WHY: the first version upload fails so the mock can show the error path
  if (versionAttempts === 1) throw new Error("d.velop antwortet mit 503 Service Unavailable.");
  return "D-004 790";
}
