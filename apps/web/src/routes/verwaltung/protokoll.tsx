import { useLoaderData, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDown, Download, Search } from "lucide-react";
import { Suspense, use, useDeferredValue, useEffect, useRef, useState } from "react";
import { VerwaltungProtokollPending } from "@/components/route-fallbacks";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditActionLabels, auditChannelLabels, auditPageSize, auditPeriods } from "@/lib/admin-filters";
import { labels } from "@/lib/access";
import { appBase } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import { formatDateTime, formatNumber } from "@/lib/format";

const sources = { manual: "Manuell", oidc: "OIDC", dms: "DMS" };
export function VerwaltungProtokollPage() {
  return (
    <Suspense fallback={<VerwaltungProtokollPending />}>
      <ProtokollContent />
    </Suspense>
  );
}

function ProtokollContent() {
  const { zeitraum = "heute", q = "", aktion, zugang } = useSearch({ from: "/app/verwaltung/protokoll" });
  const navigate = useNavigate({ from: "/verwaltung/protokoll" });
  const { audit, filters } = useLoaderData({ from: "/app/verwaltung/protokoll" });
  // WHY: replacing the route with its loading skeleton interrupts typing and drops keyboard focus
  const deferredAudit = useDeferredValue(audit);
  const result = use(deferredAudit);
  const [searchInput, setSearchInput] = useState({ urlQuery: q, value: q });
  if (searchInput.urlQuery !== q) setSearchInput({ urlQuery: q, value: q });
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Protokoll");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  if (!result) throw new Error("Das Protokoll konnte nicht geladen werden.");
  const { entries, total, seite } = result;
  const offset = (seite - 1) * auditPageSize;
  const exportQuery = new URLSearchParams(
    Object.entries(filters).flatMap(([key, value]) => (value ? [[key, value]] : [])),
  );
  const exportUrl = appBase + "api/v1/admin/audit.csv?" + exportQuery.toString();

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
            Protokoll
          </h1>
          <p className="text-muted-foreground">
            Wer hat wann welches Dokument erzeugt, abgelegt oder geändert, egal ob im Browser, aus d.velop, per API oder
            über MCP.
          </p>
        </div>
        <a href={exportUrl} download className={buttonVariants({ variant: "outline", size: "lg" })}>
          <Download data-icon="inline-start" aria-hidden="true" />
          Als CSV exportieren
        </a>
      </header>
      <Card>
        <CardContent>
          <div role="search" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3">
            <Field>
              <FieldLabel htmlFor="protokoll-zeitraum">Zeitraum</FieldLabel>
              <NativeSelect
                id="protokoll-zeitraum"
                name="zeitraum"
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
              <InputGroup>
                <InputGroupAddon>
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id="protokoll-suche"
                  name="q"
                  type="search"
                  placeholder="Akteur oder Objekt-ID"
                  autoComplete="off"
                  spellCheck={false}
                  value={searchInput.value}
                  maxLength={200}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setSearchInput({ urlQuery: q, value });
                    void navigate({
                      search: (previous) => ({ ...previous, q: value, seite: undefined }),
                      replace: true,
                    });
                  }}
                />
              </InputGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="protokoll-aktion">Aktion</FieldLabel>
              <NativeSelect
                id="protokoll-aktion"
                name="aktion"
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
                name="zugang"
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
      <Card aria-busy={deferredAudit !== audit}>
        <CardContent>
          <Table aria-label="Protokolleinträge" className={entries.length ? "min-w-165" : undefined}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" aria-sort="descending" className="text-foreground">
                  <span className="inline-flex items-center gap-1">
                    Zeit
                    <ArrowDown className="size-3" aria-hidden="true" />
                  </span>
                </TableHead>
                <TableHead scope="col">Akteur-ID</TableHead>
                <TableHead scope="col">Aktion</TableHead>
                <TableHead scope="col">Objekt-ID</TableHead>
                <TableHead scope="col">Zugang</TableHead>
                <TableHead scope="col">Ergebnis</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => {
                const timestamp = formatDateTime(entry.createdAt);
                const decision = entry.decision;
                return (
                  <TableRow key={entry.id} className="*:py-2.5 *:align-top">
                    <TableCell className="tabular-nums">
                      <time dateTime={entry.createdAt} title={timestamp}>
                        {timestamp}
                      </time>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {entry.actorId ? (
                        <span className="font-mono text-xs wrap-anywhere" translate="no">
                          {entry.actorId}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {decision ? (
                        <details className="min-w-36 wrap-anywhere">
                          <summary className="cursor-pointer font-medium">
                            {decision.folder === null && "Liste · "}
                            {labels[decision.action]}
                          </summary>
                          <div className="mt-1 grid max-w-64 gap-1 text-xs text-muted-foreground">
                            {decision.rule ?? "Keine Freigaberegel"}
                            {decision.reason === "no-grant" && <span>Keine passende Freigabe</span>}
                            {Object.entries(decision.sources).map(([key, via]) => (
                              <span key={key}>
                                {key} · {via.map((source) => sources[source]).join(", ")}
                              </span>
                            ))}
                            <span className="font-mono" translate="no">
                              Commit {decision.commit}
                            </span>
                          </div>
                        </details>
                      ) : (
                        auditActionLabels[entry.action]
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="font-mono text-xs wrap-anywhere" translate="no">
                        {entry.objectId ?? "–"}
                      </span>
                    </TableCell>
                    <TableCell>{auditChannelLabels[entry.channel]}</TableCell>
                    <TableCell>
                      <Badge variant={entry.outcome === "succeeded" ? "success" : "destructive"}>
                        {decision
                          ? decision.reason === "granted"
                            ? "Erlaubt"
                            : "Abgelehnt"
                          : entry.outcome === "succeeded"
                            ? "Erfolgreich"
                            : "Fehlgeschlagen"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
              {entries.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    <span role="status">Keine Einträge für diese Filter.</span>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
        {seite > 1 || total > auditPageSize ? (
          <CardContent>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm text-muted-foreground">
              <span aria-live="polite">
                {entries.length ? `${formatNumber(offset + 1)}–${formatNumber(offset + entries.length)}` : "0"} von{" "}
                {formatNumber(total)} Einträgen
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={seite === 1}
                  focusableWhenDisabled
                  onClick={() => void navigate({ search: (previous) => ({ ...previous, seite: seite - 1 }) })}
                >
                  Zurück
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset + auditPageSize >= total}
                  focusableWhenDisabled
                  onClick={() => void navigate({ search: (previous) => ({ ...previous, seite: seite + 1 }) })}
                >
                  Weiter
                </Button>
              </div>
            </div>
          </CardContent>
        ) : null}
      </Card>
    </>
  );
}
