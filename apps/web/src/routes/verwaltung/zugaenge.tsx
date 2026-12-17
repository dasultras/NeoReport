import { createColumnHelper } from "@tanstack/react-table";
import { useLoaderData, useRouter } from "@tanstack/react-router";
import type { InferRequestType, InferResponseType } from "hono/client";
import { Copy, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useDocumentTitle } from "@/lib/document-title";
import { errorToast } from "@/lib/error-texts";
import { formatDateTime } from "@/lib/format";

const admin = api.api.v1.admin;
type ApiKey = InferResponseType<(typeof admin)["api-keys"]["$get"], 200>[number];
type McpGrant = Omit<InferResponseType<(typeof admin)["mcp-access"]["$get"], 200>[number], "userId">;

const scopes = {
  render: "Dokumente erzeugen",
  batch: "Dokumente erzeugen und Download-Aufträge starten",
} as const satisfies Record<ApiKey["scope"], string>;

const apiKeyColumn = createColumnHelper<DataTableFeatures, ApiKey>();
const mcpColumn = createColumnHelper<DataTableFeatures, McpGrant>();

async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.add({ type: "success", title: "In Zwischenablage kopiert" });
  } catch {
    toast.add({
      type: "error",
      title: "Kopieren fehlgeschlagen",
      description: "Markiere den Text und kopiere von Hand.",
    });
  }
}

function AccessDate({ value }: { value?: string }) {
  if (!value) return "–";
  const formatted = formatDateTime(value);
  return (
    <time dateTime={value} title={formatted} className="whitespace-nowrap tabular-nums">
      {formatted}
    </time>
  );
}

function RevokeAccess({ id, kind, name }: { id: string; kind: "key" | "mcp"; name: string }) {
  const router = useRouter();
  const trigger = useRef<HTMLSpanElement>(null);
  const [pending, setPending] = useState(false);
  const isKey = kind === "key";

  async function revoke() {
    setPending(true);
    const action = isKey ? "apiKeyRevoke" : "mcpRevoke";
    try {
      const response = await (
        isKey
          ? admin["api-keys"][":keyId"].$delete({ param: { keyId: id } })
          : admin["mcp-access"][":grantId"].$delete({ param: { grantId: id } })
      ).catch(() => undefined);
      if (response?.ok) {
        toast.add({ type: "success", title: isKey ? "API-Schlüssel widerrufen" : "MCP-Zugriff entzogen" });
      } else {
        toast.add(errorToast(action, response?.status));
        if (response?.status !== 404) return;
      }

      if (trigger.current?.contains(document.activeElement)) {
        trigger.current.closest('[data-slot="card"]')?.querySelector("h2")?.focus();
      }
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <span ref={trigger}>
      <ConfirmButton
        label={isKey ? "Widerrufen" : "Zugriff entziehen"}
        title={isKey ? `„${name}“ widerrufen?` : `MCP-Zugriff für ${name} entziehen?`}
        description={
          isKey
            ? "Das Fachverfahren kann diesen Schlüssel danach nicht mehr verwenden."
            : "Die Anwendung braucht für dieses Konto eine neue OAuth-Freigabe."
        }
        pending={pending ? (isKey ? "Wird widerrufen…" : "Wird entzogen…") : undefined}
        onConfirm={() => void revoke()}
      />
    </span>
  );
}

const apiKeyColumns = apiKeyColumn.columns([
  apiKeyColumn.accessor("name", {
    header: "Name",
    cell: ({ row: { original: key } }) => (
      <span className="flex min-w-28 flex-col gap-1">
        <span className="line-clamp-2 font-semibold wrap-anywhere" title={key.name}>
          {key.name}
        </span>
        {key.start ? <span className="font-mono text-xs break-all text-muted-foreground">{key.start}…</span> : null}
      </span>
    ),
  }),
  apiKeyColumn.accessor((key) => scopes[key.scope], { id: "scope", header: "Berechtigung" }),
  apiKeyColumn.accessor("createdAt", {
    header: "Erstellt",
    sortDescFirst: true,
    cell: ({ getValue }) => <AccessDate value={getValue()} />,
  }),
  apiKeyColumn.accessor((key) => key.lastUsedAt ?? undefined, {
    id: "lastUsedAt",
    header: "Zuletzt verwendet",
    sortDescFirst: true,
    sortUndefined: "last",
    cell: ({ getValue }) => <AccessDate value={getValue()} />,
  }),
  apiKeyColumn.display({
    id: "action",
    header: () => <span className="sr-only">Aktion</span>,
    cell: ({ row: { original: key } }) => <RevokeAccess id={key.id} kind="key" name={key.name} />,
  }),
]);

const mcpColumns = mcpColumn.columns([
  mcpColumn.accessor((grant) => grant.clientName ?? grant.clientId, {
    id: "application",
    header: "Anwendung",
    cell: ({ row: { original: grant }, getValue }) => (
      <span className="block min-w-32">
        {grant.clientName == null ? (
          <code className="font-mono break-all">{getValue()}</code>
        ) : (
          <span className="line-clamp-2 wrap-anywhere" title={getValue()}>
            {getValue()}
          </span>
        )}
      </span>
    ),
  }),
  mcpColumn.accessor("userName", {
    header: "Konto",
    cell: ({ getValue }) => (
      <span className="line-clamp-2 wrap-anywhere" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  mcpColumn.accessor("scopes", {
    header: "Scopes",
    enableSorting: false,
    cell: ({ getValue }) => (
      <code className="block min-w-32 font-mono text-xs wrap-anywhere">{getValue().join(" ")}</code>
    ),
  }),
  mcpColumn.accessor("createdAt", {
    header: "Freigegeben",
    sortDescFirst: true,
    cell: ({ getValue }) => <AccessDate value={getValue()} />,
  }),
  mcpColumn.display({
    id: "action",
    header: () => <span className="sr-only">Aktion</span>,
    cell: ({ row: { original: grant } }) => <RevokeAccess id={grant.id} kind="mcp" name={grant.userName} />,
  }),
]);

function ApiKeys({ keys }: { keys: ApiKey[] }) {
  const router = useRouter();
  const createButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const [form, setForm] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKey["scope"]>("render");
  const [secret, setSecret] = useState<string>();
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    if (form) nameInput.current?.focus();
    else if (secret) copyButton.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      createButton.current?.focus();
    }
  }, [form, secret]);

  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const response = await admin["api-keys"].$post({ json: { name: name.trim(), scope } });
      if (!response.ok) {
        toast.add(errorToast("apiKeyCreate", response.status));
        return;
      }
      setSecret((await response.json()).secret);
      setForm(false);
      toast.add({ type: "success", title: "API-Schlüssel erstellt" });
    } catch {
      toast.add(errorToast("apiKeyCreate"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="gap-x-3">
        <CardTitle>
          <h2 tabIndex={-1} className="scroll-mt-20 outline-none">
            API-Schlüssel für Fachverfahren
          </h2>
        </CardTitle>
        <CardDescription>
          Fachverfahren senden den Schlüssel im Header <code className="font-mono">X-API-Key</code>.{" "}
          <a
            href={new URL("api/docs", document.baseURI).href}
            className="rounded-sm font-semibold text-foreground underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid active:bg-accent"
          >
            API-Dokumentation
          </a>
        </CardDescription>
        {!form ? (
          <CardAction>
            <Button
              ref={createButton}
              variant="outline"
              disabled={Boolean(secret)}
              onClick={() => {
                returnFocus.current = true;
                setName("");
                setScope("render");
                setForm(true);
              }}
            >
              <Plus data-icon="inline-start" aria-hidden="true" /> Schlüssel erstellen
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {form ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-end gap-3"
          >
            <Field className="gap-2">
              <FieldLabel htmlFor="key-name">Wofür ist der Schlüssel?</FieldLabel>
              <Input
                ref={nameInput}
                id="key-name"
                name="name"
                autoComplete="off"
                value={name}
                onChange={(event) => setName(event.target.value)}
                readOnly={busy}
                required
                maxLength={100}
              />
            </Field>
            <Field className="gap-2">
              <FieldLabel htmlFor="key-scope">Darf</FieldLabel>
              <NativeSelect
                id="key-scope"
                name="scope"
                className="w-full min-w-0"
                value={scope}
                disabled={busy}
                onChange={(event) => setScope(event.target.value === "batch" ? "batch" : "render")}
              >
                <NativeSelectOption value="render">{scopes.render}</NativeSelectOption>
                <NativeSelectOption value="batch">{scopes.batch}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !name.trim()} focusableWhenDisabled={busy}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                {busy ? "Wird erstellt…" : "Erstellen"}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setForm(false)}>
                Abbrechen
              </Button>
            </div>
          </form>
        ) : null}
        {secret ? (
          <Field role="group" aria-labelledby="issued-key-label" className="gap-2">
            <FieldTitle id="issued-key-label">Neuer API-Schlüssel. Er wird nur jetzt angezeigt.</FieldTitle>
            <code className="rounded-md bg-secondary p-2 font-mono leading-snug break-all" translate="no">
              {secret}
            </code>
            <div className="flex flex-wrap gap-2">
              <Button
                ref={copyButton}
                variant="outline"
                aria-describedby="issued-key-label"
                onClick={() => void copy(secret)}
              >
                <Copy data-icon="inline-start" aria-hidden="true" /> Kopieren
              </Button>
              <Button
                onClick={() => {
                  setSecret(undefined);
                  // WHY: a failed list refresh must not hide a secret before it can be copied
                  void router.invalidate();
                }}
              >
                Fertig
              </Button>
            </div>
          </Field>
        ) : null}
        <DataTable
          label="API-Schlüssel"
          columns={apiKeyColumns}
          data={keys}
          getRowId={(key) => key.id}
          emptyText="Keine aktiven API-Schlüssel."
          search={{
            placeholder: "Name suchen",
            emptyText: "Keine passenden API-Schlüssel.",
            text: (key) => key.name,
          }}
          initialSorting={{ id: "name", desc: false }}
        />
      </CardContent>
    </Card>
  );
}

function McpAccess({ grants }: { grants: McpGrant[] }) {
  const endpoint = new URL("api/mcp", document.baseURI).href;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 tabIndex={-1} className="scroll-mt-20 outline-none">
            MCP-Zugänge
          </h2>
        </CardTitle>
        <CardDescription>
          Agents arbeiten auf eigenen <code className="font-mono">mcp/*</code>-Branches, angemeldet mit dem Konto der
          Person.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field className="gap-2">
          <FieldLabel htmlFor="mcp-url">MCP-Adresse</FieldLabel>
          <InputGroup>
            <InputGroupInput id="mcp-url" className="font-mono" value={endpoint} readOnly />
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-sm" aria-label="MCP-Adresse kopieren" onClick={() => void copy(endpoint)}>
                <Copy aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <DataTable
          label="MCP-Freigaben"
          columns={mcpColumns}
          data={grants}
          getRowId={(grant) => grant.id}
          emptyText="Keine MCP-Freigaben vorhanden."
          search={{
            placeholder: "Anwendung oder Konto",
            emptyText: "Keine passenden MCP-Freigaben.",
            text: (grant) => `${grant.clientName ?? grant.clientId} ${grant.userName}`,
          }}
          initialSorting={{ id: "application", desc: false }}
        />
      </CardContent>
    </Card>
  );
}

function OidcSettings({ settings }: { settings: InferResponseType<typeof admin.oidc.$get, 200> }) {
  const { pending, locked, issuer, clientId } = settings;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const router = useRouter();
  async function save(json: InferRequestType<typeof admin.oidc.$post>["json"]) {
    setSaving(true);
    try {
      const result = await admin.oidc.$post({ json });
      if (!result.ok) throw new Error();
      if ("activate" in json) {
        location.replace(new URL("anmelden", document.baseURI));
        return;
      }
      setEditing(false);
      await router.invalidate();
    } catch {
      toast.add({
        type: "error",
        title: "Änderung fehlgeschlagen",
        description: "Prüfe die Anmeldedaten und lade die Seite neu.",
      });
    } finally {
      setSaving(false);
    }
  }
  const link = pending && new URL("anmelden?oidc=" + pending.id, document.baseURI).href;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Single Sign-on mit OpenID Connect</h2>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          Aktiver Anbieter · {issuer} · Client-ID {clientId}
          {locked && <span className="block">Durch Umgebungsvariablen festgelegt</span>}
        </CardDescription>
        {!locked && !pending && !editing && (
          <CardAction>
            <Button variant="outline" onClick={() => setEditing(true)}>
              Anbieter wechseln
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {editing && (
        <CardContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void save({
                issuer: String(data.get("issuer")),
                clientId: String(data.get("clientId")),
                clientSecret: String(data.get("clientSecret")) || undefined,
              });
            }}
          >
            <p className="text-sm text-muted-foreground">
              Registriere beim neuen Anbieter diese Callback-URL{" "}
              <code className="break-all">{new URL("api/auth/callback/oidc", document.baseURI).href}</code>. Der
              bisherige Anbieter bleibt bis zur Aktivierung verfügbar.
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="oidc-issuer">Issuer-URL</FieldLabel>
                <Input autoFocus required id="oidc-issuer" name="issuer" type="url" maxLength={2048} />
              </Field>
              <Field>
                <FieldLabel htmlFor="oidc-client">Client-ID</FieldLabel>
                <Input required id="oidc-client" name="clientId" maxLength={512} />
              </Field>
              <Field>
                <FieldLabel htmlFor="oidc-secret">Client-Secret (optional)</FieldLabel>
                <Input
                  id="oidc-secret"
                  type="password"
                  autoComplete="new-password"
                  name="clientSecret"
                  maxLength={4096}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={saving} type="submit">
                Wechsel vorbereiten
              </Button>
              <Button disabled={saving} variant="outline" type="button" onClick={() => setEditing(false)}>
                Abbrechen
              </Button>
            </div>
          </form>
        </CardContent>
      )}
      {pending && link && (
        <CardContent className="flex flex-col gap-3">
          <p className="font-semibold wrap-anywhere">
            Neuer Anbieter · {pending.issuer} · Client-ID {pending.clientId}
          </p>
          <p className="text-sm text-muted-foreground">
            {pending.verified
              ? "Dein neues Konto ist verknüpft."
              : "Melde dich beim neuen Anbieter an, um dein Konto zu verknüpfen."}{" "}
            Teile den Link vor der Aktivierung mit allen, die ihre bisherigen Rechte behalten sollen. Verknüpfungen
            gelten 24 Stunden.{" "}
            {locked &&
              "Die Aktivierung erfolgt beim Deployment. Dafür muss mindestens ein verknüpfter Admin angemeldet bleiben."}
          </p>
          <p className="text-sm">Verknüpfte Konten · {pending.linked}</p>
          <div className="flex flex-wrap items-center gap-2">
            {!pending.verified && <Button onClick={() => location.assign(link)}>Neues Konto verknüpfen</Button>}
            <Button variant="outline" onClick={() => void copy(link)}>
              <Copy data-icon="inline-start" aria-hidden="true" />
              Link kopieren
            </Button>
            {!locked && (
              <>
                <ConfirmButton
                  label="Anbieter aktivieren"
                  title="Anbieter wechseln und alle abmelden?"
                  description="Alle Sitzungen und MCP-Freigaben enden. Nur verknüpfte Konten behalten beim neuen Anbieter ihre bisherigen Rechte. Externe Gruppen müssen neu bestätigt werden."
                  disabled={!pending.verified || saving}
                  onConfirm={() => void save({ activate: pending.id })}
                />
                <Button variant="outline" disabled={saving} onClick={() => void save({ cancel: pending.id })}>
                  Wechsel abbrechen
                </Button>
              </>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
}

export function VerwaltungZugaengePage() {
  const { keys, grants, oidc } = useLoaderData({ from: "/app/verwaltung/zugaenge" });
  const heading = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Zugänge");
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-[-0.03em] outline-none">
          Zugänge
        </h1>
        <p className="text-muted-foreground">
          {oidc
            ? "API-Schlüssel, MCP-Freigaben und Single Sign-on."
            : "API-Schlüssel für Fachverfahren und MCP-Freigaben für KI-Agents."}
        </p>
      </header>
      <ApiKeys keys={keys} />
      <McpAccess grants={grants} />
      {oidc && <OidcSettings settings={oidc} />}
    </>
  );
}
