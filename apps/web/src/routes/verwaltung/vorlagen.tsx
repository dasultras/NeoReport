import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

type Template = InferResponseType<typeof api.api.v1.admin.templates.$get, 200>["templates"][number];
type Installation = InferResponseType<(typeof api.api.v1.admin.dvelop)[":repoId"]["installation-test"]["$get"], 200>;

const helper = createColumnHelper<DataTableFeatures, Template>();
const columns = helper.columns([
  helper.accessor("title", {
    header: "Vorlage",
    cell: ({ row }) => (
      <Link
        to="/vorlagen/$templateId"
        params={{ templateId: row.original.id }}
        className="font-semibold hover:underline"
      >
        {row.original.title}
      </Link>
    ),
  }),
  helper.accessor("id", {
    header: "ID",
    cell: ({ getValue }) => <span className="font-mono text-muted-foreground">{getValue()}</span>,
  }),
  helper.accessor("description", { header: "Beschreibung" }),
]);

export function VerwaltungVorlagenPage() {
  const { repository, dms } = useLoaderData({ from: "/app/verwaltung/vorlagen" });
  const { q = "" } = useSearch({ from: "/app/verwaltung/vorlagen" });
  const navigate = useNavigate({ from: "/verwaltung/vorlagen" });
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const needle = q.trim().toLocaleLowerCase("de");
  const visible = repository.templates.filter((template) =>
    [template.title, template.id, template.description ?? ""].some((value) =>
      value.toLocaleLowerCase("de").includes(needle),
    ),
  );

  async function sync() {
    setSyncing(true);
    try {
      const response = await api.api.v1.admin.templates.sync.$post();
      if (!response.ok) throw new Error("Sync failed");
      await router.invalidate();
      toast.add({ type: "success", title: "Vorlagen synchronisiert" });
    } catch {
      toast.add({ type: "error", title: "Vorlagen konnten nicht synchronisiert werden" });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Vorlagen & Repositories</h1>
        <Button size="lg" disabled={syncing} onClick={() => void sync()}>
          {syncing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
          {syncing ? "Synchronisiert…" : "Jetzt synchronisieren"}
        </Button>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Geladener Repository-Stand</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            {[
              ["Branch", repository.branch],
              ["Commit", repository.commitSha],
              ["Geladen am", formatDateTime(repository.loadedAt)],
              ["Typst", repository.typstVersion],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-mono text-sm break-all">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Vorlagen</h2>
          </CardTitle>
          <InputGroup className="w-full sm:w-72">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Vorlagen durchsuchen"
              placeholder="Name, ID oder Beschreibung"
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
            emptyText={q ? "Keine Vorlage passt zur Suche." : "Das Repository enthält keine Vorlagen."}
          />
        </CardContent>
      </Card>
      {dms.adapter === "dvelop" ? <DvelopInstallation /> : null}
    </>
  );
}

function DvelopInstallation() {
  const [repoId, setRepoId] = useState("");
  const [result, setResult] = useState<Installation>();
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    setResult(undefined);
    try {
      const response = await api.api.v1.admin.dvelop[":repoId"]["installation-test"].$get({
        param: { repoId: repoId.trim() },
      });
      if (!response.ok) throw new Error("Installation test failed");
      setResult(await response.json());
    } catch {
      toast.add({
        type: "error",
        title: "d.velop-Installationstest fehlgeschlagen",
        description: "Prüfe die Repository-ID und deine d.velop-Sitzung.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">d.velop-Installationstest</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void check();
          }}
        >
          <Field className="max-w-xs">
            <FieldLabel htmlFor="dvelop-admin-repo">d.velop-Repository-ID</FieldLabel>
            <Input
              id="dvelop-admin-repo"
              value={repoId}
              onChange={(event) => setRepoId(event.target.value)}
              required
              disabled={busy}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={busy || !repoId.trim()}>
            Installation prüfen
          </Button>
        </form>
        {result ? (
          <div role="status" className="flex flex-col gap-2 text-sm">
            <p>
              {result.repository.name ?? result.repository.id} · {result.categories} Kategorien · Quelle{" "}
              {result.sourceId}
            </p>
            {result.bindings.length ? (
              <ul className="flex flex-col gap-1">
                {result.bindings.map((binding) => (
                  <li key={binding.bindingId}>
                    <strong>
                      {binding.templateId} ({binding.bindingId})
                    </strong>
                    {": "}
                    {[...binding.problems, ...binding.unmapped].join(", ") || "Zuordnung geprüft"}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Keine Zuordnungen für dieses Repository.</p>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
