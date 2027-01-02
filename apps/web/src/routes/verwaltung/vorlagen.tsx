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

type Repository = InferResponseType<typeof api.api.v1.admin.templates.$get, 200>[number];
type Template = Repository["templates"][number];
type Installation = InferResponseType<(typeof api.api.v1.admin.dvelop)[":repoId"]["installation-test"]["$get"], 200>;

const helper = createColumnHelper<DataTableFeatures, Template>();
const columns = helper.columns([
  helper.accessor("title", {
    header: "Vorlage",
    cell: ({ row }) => (
      <Link
        to="/vorlagen/$templateRepoId/$templateId"
        params={{ templateRepoId: row.original.templateRepoId, templateId: row.original.id }}
        title={row.original.title}
        className="line-clamp-2 font-semibold underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
      >
        {row.original.title}
      </Link>
    ),
  }),
  helper.accessor("repositoryName", { header: "Repository" }),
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
  const { repository: repositories, dms } = useLoaderData({ from: "/app/verwaltung/vorlagen" });
  const router = useRouter();
  const [busy, setBusy] = useState<string>();
  const [editing, setEditing] = useState<Repository | "new">();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Vorlagen & Repositories");
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  const current = editing === "new" ? undefined : editing;
  const templates = repositories.flatMap((repo) => repo.templates);

  async function sync(id: string, form?: FormData) {
    setBusy(id);
    try {
      const endpoint = api.api.v1.admin.templates;
      const response = await (
        form
          ? endpoint.$post({
              json: {
                edit: !!current,
                id,
                name: String(form.get("name")),
                branch: String(form.get("branch")),
                url: String(form.get("url")),
              },
            })
          : endpoint[":templateRepoId"].sync.$post({ param: { templateRepoId: id } })
      ).catch(() => undefined);
      await router.invalidate();
      if (!response?.ok) {
        if (form && response?.status === 502) setEditing(undefined);
        toast.add(
          response?.status === 409
            ? { type: "error", title: "Repository-ID ist vergeben oder gesperrt." }
            : response?.status === 400
              ? { type: "error", title: "Prüfe ID, Branch und HTTPS-Adresse ohne Zugangsdaten." }
              : errorToast("templateSync", response?.status),
        );
        return;
      }
      const result = await response.json();
      setEditing(undefined);
      toast.add({
        type: "success",
        title: "Vorlagen synchronisiert",
        description: `${result.name} · ${result.commitSha?.slice(0, 7)}`,
      });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          Vorlagen & Repositories
        </h1>
        <Button disabled={!!busy || !!editing} onClick={() => setEditing("new")}>
          Repository hinzufügen
        </Button>
      </header>
      {editing && (
        <Card>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                void sync(current?.id ?? String(form.get("id")), form);
              }}
            >
              <Field>
                <FieldLabel htmlFor="source-name">Name</FieldLabel>
                <Input id="source-name" name="name" required maxLength={120} defaultValue={current?.name} />
              </Field>
              <Field>
                <FieldLabel htmlFor="source-id">Git-Repository-ID</FieldLabel>
                <Input
                  id="source-id"
                  name="id"
                  required
                  readOnly={!!current}
                  pattern="[a-z0-9][a-z0-9\-]{0,62}"
                  defaultValue={current?.id}
                  placeholder="personal"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="source-url">Git-Adresse (HTTPS ohne Zugangsdaten)</FieldLabel>
                <Input
                  id="source-url"
                  type="url"
                  name="url"
                  required
                  pattern="https://.+"
                  defaultValue={current?.url}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="source-branch">Branch</FieldLabel>
                <Input id="source-branch" name="branch" required defaultValue={current?.branch ?? "main"} />
              </Field>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={!!busy}>
                  Speichern und synchronisieren
                </Button>
                <Button type="button" disabled={!!busy} variant="outline" onClick={() => setEditing(undefined)}>
                  Abbrechen
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Repositories</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {repositories.length === 0 && (
            <p className="text-sm text-muted-foreground">Noch kein Repository eingerichtet.</p>
          )}
          {repositories.map((repo) => (
            <div key={repo.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold">
                  {repo.name} <span className="font-mono text-sm font-normal text-muted-foreground">{repo.id}</span>
                </h3>
                <p className="text-sm text-muted-foreground">
                  {repo.branch} ·{" "}
                  {repo.loadedAt
                    ? `${repo.commitSha?.slice(0, 7)} · ${formatDateTime(repo.loadedAt)} · Typst ${repo.typstVersion}`
                    : "Nicht geladen"}
                </p>
                {repo.error && <p className="text-sm wrap-break-word text-destructive">{repo.error}</p>}
              </div>
              {repo.locked ? (
                <span className="text-sm text-muted-foreground">Per Environment festgelegt</span>
              ) : (
                <Button variant="ghost" disabled={!!busy || !!editing} onClick={() => setEditing(repo)}>
                  Bearbeiten
                </Button>
              )}
              <Button
                variant="outline"
                focusableWhenDisabled={!!busy}
                disabled={!!busy || !!editing}
                onClick={() => void sync(repo.id)}
              >
                {busy === repo.id ? <Spinner /> : <RefreshCw />}
                {busy === repo.id ? "Wird synchronisiert…" : "Synchronisieren"}
              </Button>
            </div>
          ))}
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
            data={templates}
            getRowId={(template) => `${template.templateRepoId}/${template.id}`}
            unit={["Vorlage", "Vorlagen"]}
            emptyText="Keine Vorlagen für dich freigegeben."
            search={{
              placeholder: "Name, Repository, ID oder Beschreibung",
              emptyText: "Keine Vorlage passt zur Suche.",
              text: (template) =>
                `${template.title} ${template.repositoryName} ${template.id} ${template.description ?? ""}`,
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
                      <li key={`${binding.templateRepoId}/${binding.bindingId}`}>
                        <strong>
                          {binding.templateRepoId} / {binding.templateId} ({binding.bindingId})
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
