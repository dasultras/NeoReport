import { useSyncExternalStore } from "react";
import { currentUser } from "@/mock/data";

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

const day = 24 * 60;

export const instance = { typst: "0.14.2", typstTs: "0.7.0", branch: "main" };

export type Repository = {
  name: string;
  description: string;
  mountedAs: string;
  ref: string;
  lastChange: { message: string; author: string; at: string };
  update?: string;
};

export const repositories: Repository[] = [
  {
    name: "vorlagen",
    description: "Haupt-Repository",
    mountedAs: "/",
    ref: "main @ a3f9c12",
    lastChange: { message: "Gebührenbescheid: Zahlungsfrist 30 Tage", author: "Lena Vogt", at: minutesAgo(120) },
  },
  {
    name: "corp-design",
    description: "Corporate Design, Fonts",
    mountedAs: "@corp/design",
    ref: "Tag v3.2.0",
    lastChange: { message: "Briefkopf mit neuem Wappen", author: "Hauptamt", at: minutesAgo(28 * day) },
  },
  {
    name: "textbausteine-bau",
    description: "Textbausteine Bauamt",
    mountedAs: "bausteine/bau",
    ref: "Tag 2026.11",
    lastChange: { message: "Nebenbestimmung Baumschutz", author: "Team Bauaufsicht", at: minutesAgo(12 * day) },
    update: "Tag 2026.12 verfügbar",
  },
];

export const lastSyncAt = minutesAgo(4);

export type JobStatus = "laeuft" | "fehler" | "abbruch" | "fertig" | "geplant";
export type JobGroup = "laufend" | "fehlgeschlagen" | "abgeschlossen" | "geplant";

export const jobStatuses: Record<
  JobStatus,
  { label: string; group: JobGroup; variant: "default" | "secondary" | "success" | "warning" | "destructive" }
> = {
  laeuft: { label: "Läuft", group: "laufend", variant: "default" },
  fehler: { label: "Wird wiederholt", group: "fehlgeschlagen", variant: "warning" },
  abbruch: { label: "Abgebrochen", group: "fehlgeschlagen", variant: "destructive" },
  fertig: { label: "Abgeschlossen", group: "abgeschlossen", variant: "success" },
  geplant: { label: "Geplant", group: "geplant", variant: "secondary" },
};

export const jobGroups: { id: JobGroup; label: string }[] = [
  { id: "laufend", label: "Laufend" },
  { id: "fehlgeschlagen", label: "Fehlgeschlagen" },
  { id: "abgeschlossen", label: "Abgeschlossen" },
  { id: "geplant", label: "Geplant" },
];

export type Attempt = { at: string; label: string; result: string; failed: boolean };

export type Job = {
  id: string;
  title: string;
  kind: "Massen-Erstellung" | "DMS-Webhook";
  progress?: { done: number; total: number };
  startedAt: string;
  attempts?: { count: number; max?: number };
  status: JobStatus;
  note?: string;
  error?: string;
  log?: Attempt[];
};

let jobs: Job[] = [
  {
    id: "J-2291",
    title: "Gebührenbescheide Abfallwirtschaft Dezember",
    kind: "Massen-Erstellung",
    progress: { done: 1488, total: 2400 },
    startedAt: minutesAgo(6),
    attempts: { count: 1 },
    status: "laeuft",
    note: "1.488 von 2.400 Bescheiden erzeugt, im Schnitt 61 ms pro Dokument. Fertig voraussichtlich in 9 Minuten.",
  },
  {
    id: "J-2290",
    title: "Webhook: Dokument geändert, D-004 790",
    kind: "DMS-Webhook",
    startedAt: minutesAgo(14),
    attempts: { count: 3, max: 5 },
    status: "fehler",
    error: "d.velop antwortet mit 503 Service Unavailable. Der Auftrag wird automatisch wiederholt.",
    log: [
      { at: minutesAgo(14), label: "Versuch 1", result: "503", failed: true },
      { at: minutesAgo(12), label: "Versuch 2, nach 2 Min.", result: "503", failed: true },
      { at: minutesAgo(8), label: "Versuch 3, nach 4 Min.", result: "503", failed: true },
      { at: minutesAgo(-1), label: "Versuch 4, nach 8 Min.", result: "geplant", failed: false },
    ],
  },
  {
    id: "J-2287",
    title: "Webhook: Dokument gelöscht, D-003 115",
    kind: "DMS-Webhook",
    startedAt: minutesAgo(day - 60),
    attempts: { count: 5, max: 5 },
    status: "abbruch",
    error: "Dokument D-003 115 existiert in d.velop nicht mehr. Nach 5 Versuchen abgebrochen.",
    log: [
      { at: minutesAgo(day - 60), label: "Versuch 1", result: "404", failed: true },
      { at: minutesAgo(day - 90), label: "Versuch 5, Ende der Wiederholungen", result: "404", failed: true },
    ],
  },
  {
    id: "J-2284",
    title: "Mahnungen Hundesteuer 4. Quartal",
    kind: "Massen-Erstellung",
    progress: { done: 860, total: 860 },
    startedAt: minutesAgo(day + 30),
    attempts: { count: 1 },
    status: "fertig",
    note: "860 Mahnungen erzeugt und an die Druckstraße übergeben.",
  },
  {
    id: "J-2283",
    title: "Webhook: Akte angelegt, BA-2026-0420",
    kind: "DMS-Webhook",
    startedAt: minutesAgo(day + 45),
    attempts: { count: 1 },
    status: "fertig",
    note: "Akte erkannt, Vorlagen für Bauakten stehen dort im Kontextmenü bereit.",
  },
  {
    id: "J-2279",
    title: "Grundsteuerbescheide 2027",
    kind: "Massen-Erstellung",
    progress: { done: 0, total: 31_200 },
    startedAt: minutesAgo(-23 * day),
    status: "geplant",
    note: "Startet mit den Daten aus dem Fachverfahren Steuern.",
  },
];

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useJobs(): Job[] {
  return useSyncExternalStore(subscribe, () => jobs);
}

function updateJob(id: string, patch: Partial<Job>) {
  jobs = jobs.map((job) => (job.id === id ? { ...job, ...patch } : job));
  for (const listener of listeners) listener();
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function retryJob(id: string) {
  await wait(700);
  updateJob(id, {
    status: "laeuft",
    attempts: { count: 1 },
    error: undefined,
    log: undefined,
    note: `Von ${currentUser.name} manuell neu gestartet. Der Auftrag läuft.`,
  });
}

export function cancelJob(id: string) {
  updateJob(id, { status: "abbruch", note: undefined, error: `Von ${currentUser.name} abgebrochen.`, log: undefined });
}

export type Channel = "Browser" | "d.velop" | "API" | "KI-Agent" | "Webhook";
export const channels: Channel[] = ["Browser", "d.velop", "API", "KI-Agent", "Webhook"];

export type ActionKind = "erzeugt" | "abgelegt" | "weiterbearbeitet" | "auftrag" | "vorlagen" | "anmeldung";
export const actionKinds: { id: ActionKind; label: string }[] = [
  { id: "erzeugt", label: "PDF erzeugt" },
  { id: "abgelegt", label: "In Akte abgelegt" },
  { id: "weiterbearbeitet", label: "PDF weiterbearbeitet" },
  { id: "auftrag", label: "Aufträge" },
  { id: "vorlagen", label: "Änderungen an Vorlagen" },
  { id: "anmeldung", label: "Anmeldungen" },
];

export type ProtocolEntry = {
  id: string;
  at: string;
  who: string;
  kind: ActionKind;
  action: string;
  object: string;
  reference?: string;
  channel: Channel;
};

const today: Omit<ProtocolEntry, "id">[] = [
  {
    at: minutesAgo(0),
    who: "Mara Krüger",
    kind: "abgelegt",
    action: "In Akte abgelegt",
    object: "Baugenehmigung, Bauantrag Petersen",
    reference: "D-004 812",
    channel: "d.velop",
  },
  {
    at: minutesAgo(1),
    who: "Mara Krüger",
    kind: "erzeugt",
    action: "PDF erzeugt",
    object: "Baugenehmigung",
    reference: "63-BV-2026-0417, a3f9c12",
    channel: "d.velop",
  },
  {
    at: minutesAgo(6),
    who: "Lena Vogt",
    kind: "auftrag",
    action: "Massen-Erstellung gestartet",
    object: "Gebührenbescheide Abfallwirtschaft Dezember",
    reference: "J-2291, 2.400 Dokumente",
    channel: "Browser",
  },
  {
    at: minutesAgo(12),
    who: "Fachverfahren Bau",
    kind: "erzeugt",
    action: "PDF erzeugt",
    object: "Gebührenbescheid",
    reference: "63-GB-2026-1183",
    channel: "API",
  },
  {
    at: minutesAgo(14),
    who: "System",
    kind: "auftrag",
    action: "Webhook fehlgeschlagen",
    object: "Dokument geändert",
    reference: "D-004 790, 503",
    channel: "d.velop",
  },
  {
    at: minutesAgo(32),
    who: "Claude Code für Lena Vogt",
    kind: "vorlagen",
    action: "Branch angelegt",
    object: "projekt/word-altbestand",
    channel: "KI-Agent",
  },
  {
    at: minutesAgo(42),
    who: "System",
    kind: "vorlagen",
    action: "Repository synchronisiert",
    object: "vorlagen, main @ a3f9c12",
    channel: "Webhook",
  },
  {
    at: minutesAgo(46),
    who: "Tim Arslan",
    kind: "weiterbearbeitet",
    action: "PDF weiterbearbeitet",
    object: "Anhörung vor Erlass, v1.7 auf v1.9",
    reference: "63-BV-2026-0391",
    channel: "Browser",
  },
  {
    at: minutesAgo(117),
    who: "Tim Arslan",
    kind: "anmeldung",
    action: "Angemeldet",
    object: "Entra ID",
    channel: "Browser",
  },
  {
    at: minutesAgo(133),
    who: "Mara Krüger",
    kind: "anmeldung",
    action: "Angemeldet",
    object: "d.velop-Sitzung",
    channel: "d.velop",
  },
];

const earlier: Omit<ProtocolEntry, "id" | "at">[] = [
  {
    who: "Mara Krüger",
    kind: "erzeugt",
    action: "PDF erzeugt",
    object: "Nachforderung von Unterlagen",
    reference: "63-BV-2026-0402",
    channel: "d.velop",
  },
  {
    who: "Mara Krüger",
    kind: "abgelegt",
    action: "In Akte abgelegt",
    object: "Nachforderung von Unterlagen, Familie Brandt",
    reference: "D-004 655",
    channel: "d.velop",
  },
  {
    who: "Fachverfahren Bau",
    kind: "erzeugt",
    action: "PDF erzeugt",
    object: "Gebührenbescheid",
    reference: "63-GB-2026-1101",
    channel: "API",
  },
  { who: "Tim Arslan", kind: "anmeldung", action: "Angemeldet", object: "Entra ID", channel: "Browser" },
  {
    who: "Lena Vogt",
    kind: "vorlagen",
    action: "Merge Request freigegeben",
    object: "Gebührenbescheid: Zahlungsfrist 30 Tage",
    channel: "Browser",
  },
  {
    who: "Massendruck Stadtkasse",
    kind: "auftrag",
    action: "Massen-Erstellung gestartet",
    object: "Mahnungen Hundesteuer 4. Quartal",
    reference: "J-2284, 860 Dokumente",
    channel: "API",
  },
  {
    who: "Tim Arslan",
    kind: "weiterbearbeitet",
    action: "PDF weiterbearbeitet",
    object: "Baugenehmigung, v2.4 auf v2.6",
    reference: "63-BV-2025-0981",
    channel: "Browser",
  },
  {
    who: "Cursor für Tim Arslan",
    kind: "vorlagen",
    action: "Vorschau gerendert",
    object: "projekt/anhoerung-frist",
    channel: "KI-Agent",
  },
];

export const protocol: ProtocolEntry[] = [
  ...today,
  ...Array.from({ length: 6 }, (_, round) =>
    earlier.map((entry, index) => ({
      ...entry,
      at: minutesAgo(day * (1 + round * 4 + Math.floor(index / 2)) + 37 * index),
    })),
  ).flat(),
].map((entry, index) => ({ ...entry, id: `P-${index}` }));

export type Period = "heute" | "7-tage" | "30-tage";
export const periods: { id: Period; label: string }[] = [
  { id: "heute", label: "Heute" },
  { id: "7-tage", label: "Letzte 7 Tage" },
  { id: "30-tage", label: "Letzte 30 Tage" },
];

export function periodStart(period: Period): Date {
  const start = new Date();
  if (period === "7-tage") start.setDate(start.getDate() - 7);
  if (period === "30-tage") start.setDate(start.getDate() - 30);
  if (period === "heute") start.setHours(0, 0, 0, 0);
  return start;
}

export const loginProviders = [
  { name: "Microsoft Entra ID", description: "Single Sign-on per OIDC für alle, die im Browser arbeiten" },
  {
    name: "d.velop Identity Provider",
    description: "Wer aus d.velop startet, arbeitet mit genau den eigenen Aktenrechten",
  },
];

export const keyScopes = ["Dokumente erzeugen", "Dokumente erzeugen und Aufträge starten"] as const;

export type ApiKey = {
  id: string;
  name: string;
  suffix: string;
  scope: (typeof keyScopes)[number];
  lastUsedAt?: string;
  createdAt: string;
};

export const apiKeys: ApiKey[] = [
  {
    id: "a81f",
    name: "Fachverfahren Bau",
    suffix: "a81f",
    scope: "Dokumente erzeugen",
    lastUsedAt: minutesAgo(13),
    createdAt: minutesAgo(222 * day),
  },
  {
    id: "3c07",
    name: "Massendruck Stadtkasse",
    suffix: "3c07",
    scope: "Dokumente erzeugen und Aufträge starten",
    lastUsedAt: minutesAgo(day),
    createdAt: minutesAgo(121 * day),
  },
];

export function createApiKey(name: string, scope: ApiKey["scope"]): { key: ApiKey; secret: string } {
  const secret = `nr_demo_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
  const suffix = secret.slice(-4);
  return { key: { id: suffix, name, suffix, scope, createdAt: new Date().toISOString() }, secret };
}

export const mcpUrl = "https://vorlagen.musterstadt.example/api/mcp";

export type Agent = { id: string; name: string; person: string; scope: string; lastSeenAt: string };

export const agents: Agent[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    person: "Lena Vogt",
    scope: "Branches anlegen, Vorschau rendern",
    lastSeenAt: minutesAgo(32),
  },
  {
    id: "cursor",
    name: "Cursor",
    person: "Tim Arslan",
    scope: "Branches anlegen, Vorschau rendern",
    lastSeenAt: minutesAgo(3 * day),
  },
];
