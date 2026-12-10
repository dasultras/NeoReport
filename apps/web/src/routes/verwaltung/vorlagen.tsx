import { createColumnHelper } from "@tanstack/react-table";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ExternalLink, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { CategoryLabel } from "@/components/category-label";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { formatDate, formatRelative } from "@/lib/format";
import { categoryOf, templates, type Template } from "@/mock/data";
import { instance, lastSyncAt, repositories } from "@/mock/verwaltung";

function offeredFor(template: Template): string {
  return template.offeredFor === "alle" ? "alle Akten" : template.offeredFor.join(", ");
}

const helper = createColumnHelper<DataTableFeatures, Template>();
const columns = helper.columns([
  helper.accessor("name", {
    header: "Vorlage",
    cell: ({ row }) => (
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{row.original.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.original.id}</span>
      </span>
    ),
  }),
  helper.accessor((template) => categoryOf(template.category).label, {
    id: "kategorie",
    header: "Kategorie",
    cell: ({ row }) => <CategoryLabel category={row.original.category} />,
  }),
  helper.accessor("schemaVersion", {
    header: "Schema",
    cell: ({ getValue }) => <span className="font-mono">v{getValue()}</span>,
  }),
  helper.accessor(offeredFor, {
    id: "angeboten",
    header: "Angeboten in d.velop für",
  }),
  helper.accessor("approvedBy", { header: "Freigabe durch" }),
  helper.accessor("changedAt", {
    header: "Geändert",
    cell: ({ getValue }) => formatDate(getValue()),
  }),
]);

function SyncButton({ onDone }: { onDone: () => void }) {
  const [syncing, setSyncing] = useState(false);

  async function sync() {
    setSyncing(true);
    await new Promise((resolve) => setTimeout(resolve, 1400));
    setSyncing(false);
    onDone();
    toast.add({
      type: "success",
      title: "Synchronisiert",
      description: "Keine neuen Commits seit dem letzten Abgleich.",
    });
  }

  return (
    <Button size="lg" disabled={syncing} onClick={() => void sync()}>
      {syncing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
      {syncing ? "Synchronisiert…" : "Jetzt synchronisieren"}
    </Button>
  );
}

export function VerwaltungVorlagenPage() {
  const { q = "" } = useSearch({ from: "/mock/verwaltung/vorlagen" });
  const navigate = useNavigate({ from: "/mock/verwaltung/vorlagen" });
  const [syncedAt, setSyncedAt] = useState<string>();
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return templates.filter((template) =>
      [template.name, template.id, categoryOf(template.category).label, offeredFor(template), template.approvedBy]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [q]);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-tight">Vorlagen & Repositories</h1>
          <p className="text-muted-foreground">
            Gepflegt wird im Git-Host per Merge Request. Hier siehst du, welchen Stand diese Instanz gerade ausliefert.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="lg"
            onClick={() =>
              toast.add({
                type: "info",
                title: "Kein Git-Host im Mock",
                description: "In echt öffnet sich das Repository.",
              })
            }
          >
            Im Git-Host öffnen
            <ExternalLink data-icon="inline-end" />
          </Button>
          <SyncButton onDone={() => setSyncedAt(new Date().toISOString())} />
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Repositories</h2>
          </CardTitle>
          <CardDescription aria-live="polite">
            {syncedAt
              ? "Gerade eben synchronisiert, keine neuen Commits"
              : `Zuletzt per Webhook synchronisiert ${formatRelative(lastSyncAt)}`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table aria-label="Repositories">
            <TableHeader>
              <TableRow>
                <TableHead>Repository</TableHead>
                <TableHead>Eingebunden als</TableHead>
                <TableHead>Stand</TableHead>
                <TableHead>Letzte Änderung</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {repositories.map((repository) => (
                <TableRow key={repository.name}>
                  <TableCell className="align-top">
                    <span className="flex flex-col gap-0.5">
                      <span className="font-mono font-semibold">{repository.name}</span>
                      <span className="text-xs text-muted-foreground">{repository.description}</span>
                    </span>
                  </TableCell>
                  <TableCell className="align-top font-mono text-muted-foreground">{repository.mountedAs}</TableCell>
                  <TableCell className="align-top font-mono">{repository.ref}</TableCell>
                  <TableCell className="align-top">
                    <span className="flex flex-col gap-0.5">
                      <span>{repository.lastChange.message}</span>
                      <span className="text-xs text-muted-foreground">
                        {repository.lastChange.author}, {formatRelative(repository.lastChange.at)}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="align-top">
                    {repository.update ? (
                      <Badge variant="warning">{repository.update}</Badge>
                    ) : (
                      <Badge variant="success">Aktuell</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="text-sm text-muted-foreground">
          <p>
            Schriften: 3 Corporate-Fonts aus <span className="font-mono">fonts/</span>. Die Lizenz erlaubt die
            Auslieferung an den Browser, die Vorschau rendert deshalb lokal.
          </p>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <CardTitle>
              <h2 className="text-lg font-bold tracking-tight">
                Vorlagen auf <span className="font-mono text-base">{instance.branch}</span>
              </h2>
            </CardTitle>
            <CardDescription>{templates.length} Vorlagen, alle mit bestandener PDF/A-Prüfung</CardDescription>
          </div>
          <InputGroup className="w-full sm:w-72">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Vorlagen durchsuchen"
              placeholder="Vorlage, Akte oder Team"
              value={q}
              onChange={(event) => void navigate({ search: { q: event.target.value }, replace: true })}
            />
          </InputGroup>
        </CardHeader>
        <CardContent>
          <DataTable
            label="Vorlagen"
            columns={columns}
            data={visible}
            getRowId={(template) => template.id}
            unit={["Vorlage", "Vorlagen"]}
            emptyText={`Keine Vorlage passt zu „${q}“.`}
          />
        </CardContent>
      </Card>
    </>
  );
}
