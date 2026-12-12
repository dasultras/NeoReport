import { useLoaderData, useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditActionLabels, auditChannelLabels, auditPageSize, auditPeriods } from "@/lib/admin-filters";
import { appBase } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

export function VerwaltungProtokollPage() {
  const { zeitraum = "heute", q = "", aktion, zugang, seite = 1 } = useSearch({ from: "/app/verwaltung/protokoll" });
  const navigate = useNavigate({ from: "/verwaltung/protokoll" });
  const { entries, total, filters } = useLoaderData({ from: "/app/verwaltung/protokoll" });
  const offset = (seite - 1) * auditPageSize;
  const exportQuery = new URLSearchParams(
    Object.entries(filters).flatMap(([key, value]) => (value ? [[key, value]] : [])),
  );
  const exportUrl = appBase + "api/v1/admin/audit.csv?" + exportQuery.toString();

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Protokoll</h1>
        {total > 0 ? (
          <a href={exportUrl} download className={buttonVariants({ variant: "outline", size: "lg" })}>
            <Download data-icon="inline-start" />
            Als CSV exportieren
          </a>
        ) : null}
      </header>
      <Card>
        <CardContent>
          <div role="search" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field>
              <FieldLabel htmlFor="protokoll-zeitraum">Zeitraum</FieldLabel>
              <NativeSelect
                id="protokoll-zeitraum"
                value={zeitraum}
                onChange={(event) => {
                  const period = auditPeriods.find((item) => item.id === event.target.value);
                  void navigate({
                    search: (previous) => ({ ...previous, zeitraum: period?.id, seite: undefined }),
                    replace: true,
                  });
                }}
              >
                {auditPeriods.map((period) => (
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
                placeholder="Akteur oder Objekt-ID"
                value={q}
                maxLength={200}
                onChange={(event) =>
                  void navigate({
                    search: (previous) => ({ ...previous, q: event.target.value, seite: undefined }),
                    replace: true,
                  })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-aktion">Aktion</FieldLabel>
              <NativeSelect
                id="protokoll-aktion"
                value={aktion ?? ""}
                onChange={(event) => {
                  const action = (Object.keys(auditActionLabels) as (keyof typeof auditActionLabels)[]).find(
                    (key) => key === event.target.value,
                  );
                  void navigate({
                    search: (previous) => ({ ...previous, aktion: action, seite: undefined }),
                    replace: true,
                  });
                }}
              >
                <NativeSelectOption value="">Alle Aktionen</NativeSelectOption>
                {Object.entries(auditActionLabels).map(([id, label]) => (
                  <NativeSelectOption key={id} value={id}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-zugang">Zugang</FieldLabel>
              <NativeSelect
                id="protokoll-zugang"
                value={zugang ?? ""}
                onChange={(event) => {
                  const channel = (Object.keys(auditChannelLabels) as (keyof typeof auditChannelLabels)[]).find(
                    (key) => key === event.target.value,
                  );
                  void navigate({
                    search: (previous) => ({ ...previous, zugang: channel, seite: undefined }),
                    replace: true,
                  });
                }}
              >
                <NativeSelectOption value="">Alle Zugänge</NativeSelectOption>
                {Object.entries(auditChannelLabels).map(([id, label]) => (
                  <NativeSelectOption key={id} value={id}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Table aria-label="Protokolleinträge">
            <TableHeader>
              <TableRow>
                {["Zeit", "Akteur-ID", "Aktion", "Objekt-ID", "Zugang", "Ergebnis"].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>
                    <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{entry.actorId ?? "–"}</TableCell>
                  <TableCell>{auditActionLabels[entry.action]}</TableCell>
                  <TableCell className="font-mono text-xs">{entry.objectId ?? "–"}</TableCell>
                  <TableCell>{auditChannelLabels[entry.channel]}</TableCell>
                  <TableCell>
                    <Badge variant={entry.outcome === "succeeded" ? "success" : "destructive"}>
                      {entry.outcome === "succeeded" ? "Erfolgreich" : "Fehlgeschlagen"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {entries.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    Keine Einträge für diese Filter.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          {seite > 1 || total > auditPageSize ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm text-muted-foreground">
              <span aria-live="polite">
                {entries.length ? offset + 1 + "–" + (offset + entries.length) : "0"} von {total} Einträgen
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={seite === 1}
                  onClick={() => void navigate({ search: (previous) => ({ ...previous, seite: seite - 1 }) })}
                >
                  Zurück
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset + auditPageSize >= total}
                  onClick={() => void navigate({ search: (previous) => ({ ...previous, seite: seite + 1 }) })}
                >
                  Weiter
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
