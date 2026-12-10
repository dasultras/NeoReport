import type { RJSFSchema, UiSchema } from "@rjsf/utils";
import { cn } from "cn";
import type { ReactNode } from "react";
import { fieldId } from "@/components/rjsf";
import { formatCurrency, formatDate } from "@/lib/format";
import { currentUser, tenant, type Akte } from "@/mock/data";

export type BaugenehmigungData = {
  antragsteller?: {
    anrede?: "Herr" | "Frau" | "keine";
    name?: string;
    strasse?: string;
    ort?: string;
    antragsdatum?: string;
    aktenzeichen?: string;
  };
  vorhaben?: {
    bezeichnung?: string;
    grundstueck?: { gemarkung?: string; flur?: string; flurstueck?: string };
    verfahren?: "vereinfacht" | "regulaer";
  };
  entscheidung?: { nebenbestimmungen?: string[]; hinweise?: string; gebuehr?: number | string };
  abschluss?: { zeichner?: string; funktion?: string; anlagen?: string[] };
};

const nebenbestimmungen = [
  {
    const: "baubeginn",
    title: "Baubeginnsanzeige",
    description: "Der Baubeginn ist der Bauaufsicht mindestens eine Woche vorher schriftlich anzuzeigen.",
  },
  {
    const: "stellplatz",
    title: "Stellplatznachweis",
    description: "Die zwei notwendigen Stellplätze sind bis zur Nutzungsaufnahme herzustellen.",
  },
  {
    const: "wasser",
    title: "Niederschlagswasser",
    description: "Niederschlagswasser ist auf dem Grundstück zu versickern.",
  },
  {
    const: "baum",
    title: "Baumschutz",
    description: "Der Baum an der östlichen Grundstücksgrenze ist während der Bauzeit zu schützen.",
  },
];

const anlagen = [
  { const: "lageplan", title: "Lageplan mit Prüfvermerk" },
  { const: "bauvorlagen", title: "Bauvorlagen mit Prüfvermerk" },
  { const: "statik", title: "Prüfbericht Standsicherheit" },
];

export const schema: RJSFSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  required: ["antragsteller", "vorhaben", "entscheidung", "abschluss"],
  properties: {
    antragsteller: {
      type: "object",
      title: "Wer hat den Antrag gestellt?",
      description: "Name und Anschrift kommen aus der Akte. Prüfe sie, bevor der Bescheid rausgeht.",
      required: ["name", "strasse", "ort", "antragsdatum", "aktenzeichen"],
      properties: {
        anrede: {
          type: "string",
          title: "Anrede",
          default: "keine",
          oneOf: [
            { const: "Herr", title: "Herr" },
            { const: "Frau", title: "Frau" },
            { const: "keine", title: "Keine Anrede" },
          ],
        },
        name: { type: "string", title: "Name" },
        strasse: { type: "string", title: "Straße und Hausnummer" },
        ort: { type: "string", title: "PLZ und Ort" },
        antragsdatum: { type: "string", format: "date", title: "Antragsdatum" },
        aktenzeichen: { type: "string", title: "Aktenzeichen" },
      },
    },
    vorhaben: {
      type: "object",
      title: "Was wird gebaut, und wo?",
      description: "Die Angaben erscheinen im Betreff und im Tenor des Bescheids.",
      required: ["bezeichnung", "grundstueck", "verfahren"],
      properties: {
        bezeichnung: { type: "string", title: "Bezeichnung des Vorhabens" },
        grundstueck: {
          type: "object",
          title: "Grundstück",
          required: ["gemarkung", "flur", "flurstueck"],
          properties: {
            gemarkung: { type: "string", title: "Gemarkung" },
            flur: { type: "string", title: "Flur" },
            flurstueck: { type: "string", title: "Flurstück" },
          },
        },
        verfahren: {
          type: "string",
          title: "Verfahren",
          default: "vereinfacht",
          oneOf: [
            {
              const: "vereinfacht",
              title: "Vereinfachtes Verfahren",
              description: "Für Wohngebäude geringer Höhe. Geprüft wird nur, was die Bauordnung dafür vorsieht.",
            },
            {
              const: "regulaer",
              title: "Reguläres Verfahren",
              description: "Für Sonderbauten und alles, was nicht unter das vereinfachte Verfahren fällt.",
            },
          ],
        },
      },
    },
    entscheidung: {
      type: "object",
      title: "Welche Auflagen gelten?",
      description: "Die Nebenbestimmungen sind freigegebene Textbausteine des Bauordnungsamts.",
      required: ["gebuehr"],
      properties: {
        nebenbestimmungen: {
          type: "array",
          title: "Nebenbestimmungen",
          uniqueItems: true,
          default: ["baubeginn", "stellplatz"],
          items: { type: "string", oneOf: nebenbestimmungen },
        },
        hinweise: { type: "string", title: "Ergänzende Hinweise" },
        gebuehr: { type: "number", title: "Gebühr in Euro", minimum: 0 },
      },
    },
    abschluss: {
      type: "object",
      title: "Wer unterschreibt, was liegt bei?",
      description: "Diese Angaben stehen auf Seite 2 des Bescheids.",
      required: ["zeichner"],
      properties: {
        zeichner: { type: "string", title: "Im Auftrag" },
        funktion: { type: "string", title: "Funktion" },
        anlagen: {
          type: "array",
          title: "Anlagen",
          uniqueItems: true,
          default: ["lageplan", "bauvorlagen"],
          items: { type: "string", oneOf: anlagen },
        },
      },
    },
  },
};

const half = { "ui:classNames": "sm:col-span-3" };
const third = { "ui:classNames": "sm:col-span-2" };

export const uiSchema: UiSchema = {
  "ui:submitButtonOptions": { norender: true },
  antragsteller: {
    "ui:step": "Antragsteller",
    anrede: third,
    name: { "ui:classNames": "sm:col-span-4" },
    antragsdatum: half,
    aktenzeichen: half,
  },
  vorhaben: {
    "ui:step": "Vorhaben",
    grundstueck: { gemarkung: third, flur: third, flurstueck: third },
    verfahren: { "ui:widget": "radio" },
  },
  entscheidung: {
    "ui:step": "Entscheidung",
    nebenbestimmungen: { "ui:widget": "checkboxes" },
    hinweise: { "ui:widget": "textarea", "ui:placeholder": "Optional, z. B. Hinweise zur Bauausführung" },
    gebuehr: { "ui:widget": "currency", "ui:placeholder": "1.240,00", ...half },
  },
  abschluss: {
    "ui:step": "Abschluss",
    zeichner: half,
    funktion: half,
    anlagen: { "ui:widget": "checkboxes" },
  },
};

export const akteUiSchema: UiSchema = {
  ...uiSchema,
  antragsteller: {
    ...uiSchema.antragsteller,
    aktenzeichen: { ...half, "ui:readonly": true, "ui:description": "Aus der Akte übernommen" },
  },
};

export function prefill(akte: Akte): BaugenehmigungData {
  return {
    antragsteller: {
      anrede: "Herr",
      name: "Jonas Petersen",
      strasse: "Lindenallee 12",
      ort: "12345 Musterstadt",
      antragsdatum: "2026-11-18",
      aktenzeichen: akte.aktenzeichen,
    },
    vorhaben: {
      bezeichnung: "Neubau eines Einfamilienhauses mit Carport",
      grundstueck: { gemarkung: "Nordfeld", flur: "7", flurstueck: "112/4" },
    },
    abschluss: { zeichner: currentUser.name, funktion: "Sachbearbeitung Bauaufsicht" },
  };
}

export const importedPayload: BaugenehmigungData = {
  antragsteller: {
    anrede: "Frau",
    name: "Derya Yilmaz",
    strasse: "Am Mühlbach 3",
    ort: "12345 Musterstadt",
    antragsdatum: "2025-02-24",
    aktenzeichen: "63-BV-2025-0981",
  },
  vorhaben: {
    bezeichnung: "Anbau eines Wintergartens",
    grundstueck: { gemarkung: "Südfeld", flur: "3", flurstueck: "88/2" },
    verfahren: "vereinfacht",
  },
  entscheidung: { nebenbestimmungen: ["baubeginn"], gebuehr: 480 },
  abschluss: { zeichner: "Tim Arslan", funktion: "Sachbearbeitung Bauaufsicht", anlagen: ["lageplan"] },
};

export const pageTwoStep = "abschluss";

const today = formatDate(new Date().toISOString());

type PreviewProps = { data: BaugenehmigungData; focusId: string | undefined; markAll: boolean; page: 1 | 2 };

export function BaugenehmigungPreview({ data, focusId, markAll, page }: PreviewProps) {
  const { antragsteller = {}, vorhaben = {}, entscheidung = {}, abschluss = {} } = data;

  function mark(paths: string[], value: ReactNode, placeholder: string) {
    const active = paths.some((path) => fieldId(path) === focusId);
    const empty = value === undefined || value === "";
    return (
      <span
        className={cn(
          "-mx-0.5 rounded-sm box-decoration-clone px-0.5 transition-colors motion-reduce:transition-none",
          active ? "bg-primary/25" : markAll && "bg-primary/10",
          empty && "text-warning",
        )}
      >
        {empty ? placeholder : value}
      </span>
    );
  }

  const lastName = antragsteller.name?.trim().split(/\s+/).pop();
  const salutation = !antragsteller.name
    ? "Sehr geehrte Damen und Herren,"
    : antragsteller.anrede === "Herr"
      ? `Sehr geehrter Herr ${lastName},`
      : antragsteller.anrede === "Frau"
        ? `Sehr geehrte Frau ${lastName},`
        : `Guten Tag ${antragsteller.name},`;
  const chosenAuflagen = nebenbestimmungen.filter((entry) => entscheidung.nebenbestimmungen?.includes(entry.const));
  const chosenAnlagen = anlagen.filter((entry) => abschluss.anlagen?.includes(entry.const));
  const gebuehr = typeof entscheidung.gebuehr === "number" ? formatCurrency(entscheidung.gebuehr) : undefined;

  return (
    <article
      aria-label="Vorschau des Bescheids"
      className="flex aspect-[1/1.414] flex-col bg-background p-[8%] font-serif text-[13px] leading-relaxed text-foreground scheme-light shadow-md ring-1 ring-foreground/10"
    >
      <div className="flex items-start justify-between gap-4 text-[11px] leading-snug">
        <div className="flex flex-col">
          <strong className="text-[13px]">{tenant}</strong>
          <span className="text-muted-foreground">Die Bürgermeisterin</span>
        </div>
        <div className="text-right text-muted-foreground">
          {currentUser.department}
          <br />
          Rathausplatz 1<br />
          12345 Musterstadt
        </div>
      </div>

      {page === 1 ? (
        <div className="mt-6 flex flex-col gap-3">
          <p className="text-[9px] text-muted-foreground underline">{tenant}, Rathausplatz 1, 12345 Musterstadt</p>
          <div className="flex flex-wrap justify-between gap-4">
            <p className="flex flex-col">
              {antragsteller.anrede === "Herr" || antragsteller.anrede === "Frau"
                ? mark(["antragsteller.anrede"], antragsteller.anrede === "Herr" ? "Herrn" : "Frau", "")
                : null}
              {mark(["antragsteller.name"], antragsteller.name, "[Name]")}
              {mark(["antragsteller.strasse"], antragsteller.strasse, "[Straße]")}
              {mark(["antragsteller.ort"], antragsteller.ort, "[PLZ Ort]")}
            </p>
            <dl className="grid grid-cols-[auto_auto] gap-x-3 text-[11px]">
              <dt className="text-muted-foreground">Aktenzeichen</dt>
              <dd className="font-mono">
                {mark(["antragsteller.aktenzeichen"], antragsteller.aktenzeichen, "[Aktenzeichen]")}
              </dd>
              <dt className="text-muted-foreground">Datum</dt>
              <dd>{today}</dd>
              <dt className="text-muted-foreground">Bearbeitung</dt>
              <dd>{currentUser.name}</dd>
            </dl>
          </div>
          <h2 className="mt-2 text-base font-bold">Baugenehmigung</h2>
          <p className="font-semibold">
            Ihr Antrag vom{" "}
            {mark(
              ["antragsteller.antragsdatum"],
              antragsteller.antragsdatum ? formatDate(antragsteller.antragsdatum) : undefined,
              "[Datum]",
            )}
            : {mark(["vorhaben.bezeichnung"], vorhaben.bezeichnung, "[Vorhaben]")}
          </p>
          <p>{mark(["antragsteller.anrede", "antragsteller.name"], salutation, "")}</p>
          <p>
            auf Ihren Antrag erteile ich Ihnen die Baugenehmigung für das oben genannte Vorhaben auf dem Grundstück
            Gemarkung {mark(["vorhaben.grundstueck.gemarkung"], vorhaben.grundstueck?.gemarkung, "[Gemarkung]")}, Flur{" "}
            {mark(["vorhaben.grundstueck.flur"], vorhaben.grundstueck?.flur, "[Flur]")}, Flurstück{" "}
            {mark(["vorhaben.grundstueck.flurstueck"], vorhaben.grundstueck?.flurstueck, "[Flurstück]")}. Das Vorhaben
            wurde im{" "}
            {mark(
              ["vorhaben.verfahren"],
              vorhaben.verfahren === "regulaer"
                ? "regulären Genehmigungsverfahren"
                : "vereinfachten Genehmigungsverfahren",
              "",
            )}{" "}
            geprüft. Die Genehmigung ergeht unter den folgenden Nebenbestimmungen.
          </p>
          <p className="font-semibold">Nebenbestimmungen</p>
          {chosenAuflagen.length > 0 ? (
            <ol className="flex list-decimal flex-col gap-1 pl-5">
              {chosenAuflagen.map((entry) => (
                <li key={entry.const}>{mark(["entscheidung.nebenbestimmungen"], entry.description, "")}</li>
              ))}
            </ol>
          ) : (
            <p className="text-warning">[keine Nebenbestimmung gewählt]</p>
          )}
          {entscheidung.hinweise ? (
            <>
              <p className="font-semibold">Hinweise</p>
              <p className="whitespace-pre-line">{mark(["entscheidung.hinweise"], entscheidung.hinweise, "")}</p>
            </>
          ) : null}
          <p className="font-semibold">Gebühr</p>
          <p>
            Für diese Genehmigung wird eine Gebühr von {mark(["entscheidung.gebuehr"], gebuehr, "[Betrag]")}{" "}
            festgesetzt. Der Betrag ist innerhalb von 30 Tagen nach Bekanntgabe auf das unten genannte Konto zu
            überweisen.
          </p>
          <p className="font-semibold">Rechtsbehelfsbelehrung</p>
          <p>
            Gegen diesen Bescheid kann innerhalb eines Monats nach Bekanntgabe Widerspruch erhoben werden. Der
            Widerspruch ist schriftlich oder zur Niederschrift bei der {tenant}, {currentUser.department}, Rathausplatz
            1, 12345 Musterstadt, einzulegen.
          </p>
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          <p>
            Die Frist ist auch gewahrt, wenn der Widerspruch innerhalb der Frist bei der Widerspruchsbehörde eingeht.
          </p>
          <p>
            Mit freundlichen Grüßen
            <br />
            Im Auftrag
          </p>
          <p className="mt-4">{mark(["abschluss.zeichner"], abschluss.zeichner, "[Name]")}</p>
          {abschluss.funktion ? <p>{mark(["abschluss.funktion"], abschluss.funktion, "")}</p> : null}
          <p className="mt-4 font-semibold">Anlagen</p>
          {chosenAnlagen.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {chosenAnlagen.map((entry) => (
                <li key={entry.const}>{mark(["abschluss.anlagen"], entry.title, "")}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">keine</p>
          )}
        </div>
      )}

      <div className="mt-auto flex justify-between pt-6 text-[10px] text-muted-foreground">
        <span>
          {tenant}, {currentUser.department}
        </span>
        <span>Seite {page} von 2</span>
      </div>
    </article>
  );
}
