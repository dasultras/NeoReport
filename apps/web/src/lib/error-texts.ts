const unreachable = "NeoReport ist gerade nicht erreichbar. Versuch es gleich noch einmal.";
const readOnly = "Du hast in NeoReport nur Leserechte.";
const tooLarge = "Die Eingaben sind größer als 100 KiB. Kürze lange Texte oder Anlagen.";
const checkFields = "Prüf die markierten Felder.";
export const dvelopUnreachable = "d.velop hat nicht geantwortet. Versuch es gleich noch einmal.";
export const dvelopExpired = "Deine d.velop-Sitzung ist abgelaufen. Melde dich in d.velop neu an.";

type ActionTexts = { title: string; invalidTitle?: string; clientError?: string } & Partial<Record<number, string>>;

export const actionErrors = {
  render: {
    title: "Das PDF konnte nicht erzeugt werden.",
    invalidTitle: "Einige Angaben passen nicht zur Vorlage.",
    404: "Die Vorlage gibt es nicht mehr. Lade die Seite neu.",
    413: tooLarge,
    422: checkFields,
    507: "Das PDF ist größer als der gesamte PDF-Speicher. Wende dich an die Administration.",
  },
  dmsStore: {
    title: "Das PDF konnte nicht im DMS abgelegt werden.",
    401: "Das DMS hat deine Anmeldung abgelehnt. Sichere deine Eingaben als PDF und melde dich neu an.",
    403: readOnly,
    404: "Kein DMS eingerichtet, oder die Vorlage gibt es nicht mehr.",
    409: "Im DMS hat sich inzwischen etwas geändert. Versuch es noch einmal, das PDF wird nicht doppelt abgelegt.",
    413: tooLarge,
    422: checkFields,
    502: "Das DMS hat nicht geantwortet. Versuch es gleich noch einmal, das PDF wird nicht doppelt abgelegt.",
  },
  dvelopStore: {
    title: "Das PDF konnte nicht in d.velop abgelegt werden.",
    403: readOnly,
    404: "Das d.velop-Objekt oder die Ablage gibt es nicht mehr.",
    409: "Der ursprüngliche Vorgang passt nicht zu diesen Eingaben. Prüf sie und sende das Formular erneut.",
    413: tooLarge,
    422: checkFields,
    502: dvelopUnreachable,
  },
  dvelopLink: {
    title: "Die Aktenverknüpfung ist wieder fehlgeschlagen.",
    401: dvelopExpired,
    404: "Das Dokument oder die Akte gibt es in d.velop nicht mehr.",
    502: dvelopUnreachable,
  },
  batchStart: {
    title: "Der Serienbrief konnte nicht gestartet werden.",
    403: readOnly,
    404: "Die Vorlage gibt es nicht mehr, oder für das Ziel DMS ist kein DMS eingerichtet.",
    413: "Die Empfängerdaten sind größer als 5 MiB. Teile sie auf mehrere Serienbriefe auf.",
  },
  example: {
    title: "Die Beispieldaten konnten nicht geladen werden.",
    404: "Diese Vorlage hat keine Beispieldaten.",
  },
  batchRetry: {
    title: "Die Wiederholung konnte nicht gestartet werden.",
    403: readOnly,
    404: "Diesen Serienbrief gibt es nicht mehr.",
  },
  batchAdmin: {
    title: "Der Auftrag konnte nicht geändert werden",
    404: "Diesen Auftrag gibt es nicht mehr.",
  },
  templateSync: {
    title: "Vorlagen konnten nicht synchronisiert werden",
    502: "Der Git-Host hat nicht geantwortet oder das Repository ist nicht lesbar. Versuch es gleich noch einmal.",
  },
  dvelopInstallation: {
    title: "d.velop-Installationstest fehlgeschlagen",
    404: "Das Repository gibt es nicht, oder d.velop ist nicht eingerichtet. Prüfe die Repository-ID.",
    502: "d.velop hat nicht geantwortet. Prüfe deine d.velop-Sitzung und versuch es noch einmal.",
  },
  apiKeyCreate: {
    title: "API-Schlüssel konnte nicht erstellt werden",
    clientError: "Versuch es gleich noch einmal.",
  },
  apiKeyRevoke: {
    title: "API-Schlüssel konnte nicht widerrufen werden",
    404: "Den Schlüssel gibt es nicht mehr. Die Liste wird neu geladen.",
  },
  mcpRevoke: {
    title: "MCP-Zugriff konnte nicht entzogen werden",
    404: "Die Freigabe gibt es nicht mehr. Die Liste wird neu geladen.",
  },
} satisfies Record<string, ActionTexts>;

// WHY: the API's English `error` strings and status codes never reach the UI
export function errorToast(action: keyof typeof actionErrors, status?: number) {
  const texts: ActionTexts = actionErrors[action];
  return {
    type: "error",
    title: (status === 422 && texts.invalidTitle) || texts.title,
    description: texts[status ?? 0] ?? (status && status < 500 ? texts.clientError : undefined) ?? unreachable,
  };
}
