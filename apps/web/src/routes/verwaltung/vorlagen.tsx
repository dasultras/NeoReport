import { createColumnHelper } from "@tanstack/react-table";
import { Link, useLoaderData, useRouter } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import { errorToast } from "@/lib/error-texts";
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
        title={row.original.title}
        className="line-clamp-2 font-semibold underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
      >
        {row.original.title}
      </Link>
    ),
  }),
  helper.accessor("id", {
    header: "ID",
    cell: ({ getValue }) => (
      <span className="block max-w-48 font-mono wrap-break-word text-muted-foreground">{getValue()}</span>
    ),
  }),
  helper.accessor("description", {
    header: "Beschreibung",
    enableSorting: false,
    cell: ({ getValue }) => (
      <span className="line-clamp-2" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
]);

export function VerwaltungVorlagenPage() {
  const { repository, dms } = useLoaderData({ from: "/app/verwaltung/vorlagen" });
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Vorlagen & Repositories");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  async function sync() {
    setSyncing(true);
    try {
      const response = await api.api.v1.admin.templates.sync.$post().catch(() => undefined);
      if (!response?.ok) {
        toast.add(errorToast("templateSync", response?.status));
        return;
      }
      const { commitSha, templates } = await response.json();
      await router.invalidate();
      toast.add({
        type: "success",
        title: "Vorlagen synchronisiert",
        description: `Stand ${commitSha.slice(0, 7)}, ${templates.length} ${templates.length === 1 ? "Vorlage" : "Vorlagen"}.`,
      });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1.5">
          <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
            Vorlagen & Repositories
          </h1>
          <p className="text-muted-foreground">
            Gepflegt wird im Git-Host per Merge Request. Hier siehst du, welchen Stand NeoReport gerade ausliefert.
          </p>
        </div>
        <Button size="lg" disabled={syncing} focusableWhenDisabled={syncing} onClick={() => void sync()}>
          {syncing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
          {syncing ? "Wird synchronisiert…" : "Jetzt synchronisieren"}
        </Button>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Geladener Repository-Stand</h2>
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
        <CardHeader>
          <CardTitle>
            <h2>Vorlagen</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            label="Vorlagen"
            columns={columns}
            data={repository.templates}
            getRowId={(template) => template.id}
            unit={["Vorlage", "Vorlagen"]}
            emptyText="Das Repository enthält keine Vorlagen."
            search={{
              placeholder: "Name, ID oder Beschreibung",
              emptyText: "Keine Vorlage passt zur Suche.",
              text: (template) => `${template.title} ${template.id} ${template.description ?? ""}`,
            }}
            initialSorting={{ id: "title", desc: false }}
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
      const response = await api.api.v1.admin.dvelop[":repoId"]["installation-test"]
        .$get({ param: { repoId: repoId.trim() } })
        .catch(() => undefined);
      if (!response?.ok) {
        toast.add(errorToast("dvelopInstallation", response?.status));
        return;
      }
      setResult(await response.json());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>d.velop-Installationstest</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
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
              readOnly={busy}
              className="font-mono"
            />
          </Field>
          <Button type="submit" variant="outline" disabled={busy || !repoId.trim()} focusableWhenDisabled={busy}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            {busy ? "Wird geprüft…" : "Installation prüfen"}
          </Button>
        </form>
        {/* WHY: screen readers miss live regions inserted together with their content */}
        <div role="status" className="flex flex-col gap-2 text-sm not-empty:mt-3">
          {result ? (
            <>
              <p>
                {result.repository.name ?? result.repository.id} · {result.categories} Kategorien · Quelle{" "}
                <span className="font-mono break-all">{result.sourceId}</span>
              </p>
              {result.bindings.length ? (
                <ul className="flex flex-col gap-1">
                  {result.bindings.map((binding) => {
                    const findings = [...binding.problems, ...binding.unmapped];
                    return (
                      <li key={binding.bindingId}>
                        <strong>
                          {binding.templateId} ({binding.bindingId})
                        </strong>
                        {": "}
                        {findings.length ? (
                          <span className="text-destructive">{findings.join(", ")}</span>
                        ) : (
                          "Zuordnung geprüft"
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p>Keine Zuordnungen für dieses Repository.</p>
              )}
            </>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
