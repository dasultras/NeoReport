export type CategoryId = "bescheid" | "schreiben" | "vertrag" | "vermerk";

export const categories: { id: CategoryId; label: string; swatch: string }[] = [
  { id: "bescheid", label: "Bescheide", swatch: "bg-category-1" },
  { id: "schreiben", label: "Schreiben", swatch: "bg-category-2" },
  { id: "vertrag", label: "Verträge", swatch: "bg-category-3" },
  { id: "vermerk", label: "Vermerke", swatch: "bg-category-4" },
];

export function categoryOf(id: CategoryId) {
  const category = categories.find((entry) => entry.id === id);
  if (!category) throw new Error(`Unknown category ${id}`);
  return category;
}

export type Template = {
  id: string;
  name: string;
  category: CategoryId;
  description: string;
  version: string;
  fieldCount: number;
  changedAt: string;
  offeredFor: "alle" | string[];
  schemaVersion: number;
  approvedBy: string;
};

function daysAgo(days: number, hour = 9): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

export const templates: Template[] = [
  {
    id: "baugenehmigung",
    name: "Baugenehmigung",
    category: "bescheid",
    description: "Genehmigungsbescheid mit Nebenbestimmungen, Gebühr und Rechtsbehelfsbelehrung.",
    version: "2.6",
    fieldCount: 14,
    changedAt: daysAgo(2),
    offeredFor: ["Bauakte"],
    schemaVersion: 4,
    approvedBy: "Team Bauaufsicht",
  },
  {
    id: "gebuehrenbescheid",
    name: "Gebührenbescheid",
    category: "bescheid",
    description: "Gebührenfestsetzung mit Kostenaufstellung und Zahlungsfrist.",
    version: "3.1",
    fieldCount: 11,
    changedAt: daysAgo(0, 8),
    offeredFor: ["Bauakte", "Kassenakte"],
    schemaVersion: 6,
    approvedBy: "Team Kasse",
  },
  {
    id: "ablehnungsbescheid",
    name: "Ablehnungsbescheid",
    category: "bescheid",
    description: "Ablehnung mit Begründung aus Textbausteinen und Rechtsbehelfsbelehrung.",
    version: "1.8",
    fieldCount: 9,
    changedAt: daysAgo(21),
    offeredFor: ["Bauakte"],
    schemaVersion: 2,
    approvedBy: "Team Bauaufsicht",
  },
  {
    id: "anhoerung",
    name: "Anhörung vor Erlass",
    category: "schreiben",
    description: "Anhörung nach § 28 VwVfG mit Frist zur Stellungnahme.",
    version: "1.9",
    fieldCount: 8,
    changedAt: daysAgo(5),
    offeredFor: ["Bauakte", "Ordnungsakte"],
    schemaVersion: 3,
    approvedBy: "Rechtsamt",
  },
  {
    id: "eingangsbestaetigung",
    name: "Eingangsbestätigung",
    category: "schreiben",
    description: "Bestätigt den Eingang eines Antrags mit Aktenzeichen und Ansprechperson.",
    version: "1.4",
    fieldCount: 6,
    changedAt: daysAgo(62),
    offeredFor: "alle",
    schemaVersion: 2,
    approvedBy: "Hauptamt",
  },
  {
    id: "nachforderung",
    name: "Nachforderung von Unterlagen",
    category: "schreiben",
    description: "Fordert fehlende Unterlagen an, mit Checkliste und Frist.",
    version: "2.2",
    fieldCount: 10,
    changedAt: daysAgo(8),
    offeredFor: ["Bauakte"],
    schemaVersion: 3,
    approvedBy: "Team Bauaufsicht",
  },
  {
    id: "dienstleistungsvertrag",
    name: "Dienstleistungsvertrag",
    category: "vertrag",
    description: "Vertrag mit Leistungsbeschreibung, Vergütung und Laufzeit.",
    version: "2.0",
    fieldCount: 18,
    changedAt: daysAgo(34),
    offeredFor: ["Vergabeakte"],
    schemaVersion: 2,
    approvedBy: "Vergabestelle",
  },
  {
    id: "aktenvermerk",
    name: "Aktenvermerk",
    category: "vermerk",
    description: "Interner Vermerk für Gesprächsnotizen und Entscheidungen, nicht für den Versand.",
    version: "1.2",
    fieldCount: 5,
    changedAt: daysAgo(121),
    offeredFor: "alle",
    schemaVersion: 1,
    approvedBy: "Hauptamt",
  },
];

export function findTemplate(id: string): Template | undefined {
  return templates.find((template) => template.id === id);
}

export type RecentDocument = {
  templateId: string;
  recipient: string;
  aktenzeichen: string;
  createdAt: string;
  fileName: string;
};

export const recentDocuments: RecentDocument[] = [
  {
    templateId: "gebuehrenbescheid",
    recipient: "Jonas Petersen",
    aktenzeichen: "63-GB-2026-1182",
    createdAt: daysAgo(0, 7),
    fileName: "Gebuehrenbescheid_63-GB-2026-1182.pdf",
  },
  {
    templateId: "anhoerung",
    recipient: "Hofmann Bau GmbH",
    aktenzeichen: "63-BV-2026-0391",
    createdAt: daysAgo(1, 15),
    fileName: "Anhoerung_63-BV-2026-0391.pdf",
  },
  {
    templateId: "baugenehmigung",
    recipient: "Derya Yilmaz",
    aktenzeichen: "63-BV-2025-0981",
    createdAt: daysAgo(6, 11),
    fileName: "Baugenehmigung_63-BV-2025-0981.pdf",
  },
  {
    templateId: "nachforderung",
    recipient: "Familie Brandt",
    aktenzeichen: "63-BV-2026-0402",
    createdAt: daysAgo(8, 14),
    fileName: "Nachforderung_63-BV-2026-0402.pdf",
  },
];

export type Akte = {
  id: string;
  title: string;
  kategorie: string;
  ordner: string;
  aktenzeichen: string;
  draftDocumentId: string;
  facts: { label: string; value: string; mono?: boolean }[];
  missingHint: string;
};

export const akten: Akte[] = [
  {
    id: "bauantrag-petersen",
    title: "Bauantrag Petersen",
    kategorie: "Bauakte",
    ordner: "Bauakten",
    aktenzeichen: "63-BV-2026-0417",
    draftDocumentId: "D-004 790",
    facts: [
      { label: "Antragsteller", value: "Jonas Petersen" },
      { label: "Anschrift", value: "Lindenallee 12, 12345 Musterstadt" },
      { label: "Aktenzeichen", value: "63-BV-2026-0417", mono: true },
      { label: "Grundstück", value: "Gemarkung Nordfeld, Flur 7, Flurstück 112/4" },
      { label: "Antrag eingegangen", value: "18.11.2026" },
    ],
    missingHint: "Die Gebühr steht nicht in der Akte. Das Formular zeigt dir, wo sie fehlt.",
  },
];

export function findAkte(id: string | undefined): Akte | undefined {
  return akten.find((akte) => akte.id === id);
}

export function templatesFor(akte: Akte): Template[] {
  return templates.filter((template) => template.offeredFor === "alle" || template.offeredFor.includes(akte.kategorie));
}

export const tenant = "Stadt Musterstadt";
export const currentUser = { name: "Mara Krüger", initials: "MK", department: "Bauordnungsamt" };
