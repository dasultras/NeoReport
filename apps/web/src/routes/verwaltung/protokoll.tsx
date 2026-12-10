import { createColumnHelper } from "@tanstack/react-table";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useMemo } from "react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { actionKinds, channels, periods, periodStart, protocol, type ProtocolEntry } from "@/mock/verwaltung";

const helper = createColumnHelper<DataTableFeatures, ProtocolEntry>();
const columns = helper.columns([
  helper.accessor("at", {
    header: "Zeit",
    cell: ({ getValue }) => (
      <time dateTime={getValue()} className="font-mono whitespace-nowrap">
        {formatDateTime(getValue())}
      </time>
    ),
  }),
  helper.accessor("who", { header: "Wer" }),
  helper.accessor("action", { header: "Aktion" }),
  helper.accessor("object", {
    header: "Objekt",
    cell: ({ row }) => (
      <span className="flex flex-col gap-0.5">
        <span>{row.original.object}</span>
        {row.original.reference ? (
          <span className="font-mono text-xs text-muted-foreground">{row.original.reference}</span>
        ) : null}
      </span>
    ),
  }),
  helper.accessor("channel", { header: "Zugang" }),
]);

function quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function toCsv(entries: ProtocolEntry[]): string {
  const header = ["Zeit", "Wer", "Aktion", "Objekt", "Referenz", "Zugang"];
  const lines = entries.map((entry) =>
    [entry.at, entry.who, entry.action, entry.object, entry.reference ?? "", entry.channel].map(quote).join(";"),
  );
  return [header.map(quote).join(";"), ...lines].join("\r\n");
}

function download(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function VerwaltungProtokollPage() {
  const { zeitraum = "heute", q = "", aktion, zugang } = useSearch({ from: "/mock/verwaltung/protokoll" });
  const navigate = useNavigate({ from: "/mock/verwaltung/protokoll" });
  const entries = useMemo(() => {
    const since = periodStart(zeitraum).toISOString();
    const needle = q.trim().toLowerCase();
    return protocol.filter(
      (entry) =>
        entry.at >= since &&
        (!aktion || entry.kind === aktion) &&
        (!zugang || entry.channel === zugang) &&
        [entry.who, entry.action, entry.object, entry.reference].join(" ").toLowerCase().includes(needle),
    );
  }, [zeitraum, q, aktion, zugang]);

  function exportCsv() {
    download(`protokoll-${zeitraum}.csv`, toCsv(entries));
    toast.add({ type: "success", title: "Export erstellt", description: `${entries.length} Einträge als CSV.` });
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-tight">Protokoll</h1>
          <p className="text-muted-foreground">
            Wer hat wann welches Dokument erzeugt, abgelegt oder geändert, egal ob im Browser, aus d.velop, per API oder
            durch einen KI-Agent.
          </p>
        </div>
        <Button variant="outline" size="lg" disabled={entries.length === 0} onClick={exportCsv}>
          <Download data-icon="inline-start" />
          Als CSV exportieren
        </Button>
      </header>
      <Card>
        <CardContent>
          <div role="search" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field>
              <FieldLabel htmlFor="protokoll-zeitraum">Zeitraum</FieldLabel>
              <NativeSelect
                id="protokoll-zeitraum"
                className="w-full"
                value={zeitraum}
                onChange={(event) =>
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      zeitraum: periods.find((period) => period.id === event.target.value)?.id,
                    }),
                    replace: true,
                  })
                }
              >
                {periods.map((period) => (
                  <NativeSelectOption key={period.id} value={period.id}>
                    {period.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-suche">Suche</FieldLabel>
              <Input
                id="protokoll-suche"
                type="search"
                placeholder="Person, Aktion oder Objekt"
                value={q}
                onChange={(event) =>
                  void navigate({ search: (previous) => ({ ...previous, q: event.target.value }), replace: true })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-aktion">Aktion</FieldLabel>
              <NativeSelect
                id="protokoll-aktion"
                className="w-full"
                value={aktion ?? ""}
                onChange={(event) =>
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      aktion: actionKinds.find((kind) => kind.id === event.target.value)?.id,
                    }),
                    replace: true,
                  })
                }
              >
                <NativeSelectOption value="">Alle Aktionen</NativeSelectOption>
                {actionKinds.map((kind) => (
                  <NativeSelectOption key={kind.id} value={kind.id}>
                    {kind.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-zugang">Zugang</FieldLabel>
              <NativeSelect
                id="protokoll-zugang"
                className="w-full"
                value={zugang ?? ""}
                onChange={(event) =>
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      zugang: channels.find((channel) => channel === event.target.value),
                    }),
                    replace: true,
                  })
                }
              >
                <NativeSelectOption value="">Alle</NativeSelectOption>
                {channels.map((channel) => (
                  <NativeSelectOption key={channel} value={channel}>
                    {channel}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <DataTable
            label="Protokolleinträge"
            columns={columns}
            data={entries}
            getRowId={(entry) => entry.id}
            emptyText="Keine Einträge für diese Filter."
          />
        </CardContent>
      </Card>
    </>
  );
}
