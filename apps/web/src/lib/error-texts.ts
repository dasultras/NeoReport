const unreachable = "NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.";
const readOnly = "Du hast in NeoReport nur Leserechte.";
const tooLarge = "Die Eingaben sind größer als 100 KiB. Kürze lange Texte oder Anlagen.";

type ActionTexts = { title: string } & Partial<Record<number, string>>;

export const actionErrors = {
  render: {
    title: "Das PDF konnte nicht erzeugt werden.",
    404: "Die Vorlage gibt es nicht mehr. Lade die Seite neu.",
    413: tooLarge,
    507: "Das PDF ist größer als der gesamte PDF-Speicher. Wende dich an die Administration.",
  },
  dmsStore: {
    title: "Das PDF konnte nicht im DMS abgelegt werden.",
    403: readOnly,
    404: "Kein DMS eingerichtet, oder die Vorlage gibt es nicht mehr.",
    409: "Im DMS hat sich inzwischen etwas geändert. Versuch es noch einmal, das PDF wird nicht doppelt abgelegt.",
    413: tooLarge,
    502: "Das DMS hat nicht geantwortet. Versuch es gleich noch einmal, das PDF wird nicht doppelt abgelegt.",
  },
  dvelopStore: {
    title: "Das PDF konnte nicht in d.velop abgelegt werden.",
    403: readOnly,
    404: "Das d.velop-Objekt oder die Ablage gibt es nicht mehr.",
    409: "Der ursprüngliche Vorgang passt nicht zu diesen Eingaben. Prüf sie und sende das Formular erneut.",
    413: tooLarge,
    422: "Prüf die markierten Felder.",
    502: "d.velop hat nicht geantwortet. Versuch es gleich noch einmal.",
  },
  batchStart: {
    title: "Der Serienbrief konnte nicht gestartet werden.",
    403: readOnly,
    404: "Die Vorlage gibt es nicht mehr, oder für das Ziel DMS ist kein DMS eingerichtet.",
    413: "Die Empfängerdaten sind größer als 5 MiB. Teile sie auf mehrere Serienbriefe auf.",
  },
  batchRetry: {
    title: "Die Wiederholung konnte nicht gestartet werden.",
    403: readOnly,
    404: "Diesen Serienbrief gibt es nicht mehr.",
  },
} satisfies Record<string, ActionTexts>;

// WHY: the API's English `error` strings and status codes never reach the UI
export function errorToast(action: keyof typeof actionErrors, status?: number) {
  const texts: ActionTexts = actionErrors[action];
  return { type: "error", title: texts.title, description: (status && texts[status]) || unreachable };
}
