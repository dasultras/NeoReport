import { useLoaderData, useRouter } from "@tanstack/react-router";
import { Copy, Plus } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

type Access = ReturnType<typeof useAccess>;
const scopes = {
  render: "Dokumente erzeugen",
  batch: "Dokumente erzeugen und Download-Aufträge starten",
} as const;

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

function useAccess() {
  return useLoaderData({ from: "/app/verwaltung/zugaenge" });
}

function ApiKeys({ keys }: { keys: Access["keys"] }) {
  const router = useRouter();
  const [form, setForm] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<keyof typeof scopes>("render");
  const [secret, setSecret] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const response = await api.api.v1.admin["api-keys"].$post({ json: { name: name.trim(), scope } });
      if (!response.ok) throw new Error("Key creation failed");
      setSecret((await response.json()).secret);
      setForm(false);
      setName("");
      setScope("render");
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "API-Schlüssel konnte nicht erstellt werden" });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(keyId: string) {
    try {
      const response = await api.api.v1.admin["api-keys"][":keyId"].$delete({ param: { keyId } });
      if (!response.ok) throw new Error("Key revocation failed");
      setSecret(undefined);
      toast.add({ type: "success", title: "API-Schlüssel widerrufen" });
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "API-Schlüssel konnte nicht widerrufen werden" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">API-Schlüssel für Fachverfahren</h2>
        </CardTitle>
        {!form ? (
          <Button
            variant="outline"
            onClick={() => {
              setSecret(undefined);
              setForm(true);
            }}
          >
            <Plus data-icon="inline-start" /> Schlüssel erstellen
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {form ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="grid items-end gap-3 md:grid-cols-2"
          >
            <Field>
              <FieldLabel htmlFor="key-name">Wofür ist der Schlüssel?</FieldLabel>
              <Input
                id="key-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={100}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="key-scope">Darf</FieldLabel>
              <NativeSelect
                id="key-scope"
                value={scope}
                onChange={(event) => setScope(event.target.value === "batch" ? "batch" : "render")}
              >
                <NativeSelectOption value="render">{scopes.render}</NativeSelectOption>
                <NativeSelectOption value="batch">{scopes.batch}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !name.trim()}>
                Erstellen
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setForm(false)}>
                Abbrechen
              </Button>
            </div>
          </form>
        ) : null}
        {secret ? (
          <Field>
            <FieldLabel htmlFor="issued-key">Neuer API-Schlüssel. Er wird nur jetzt angezeigt.</FieldLabel>
            <InputGroup>
              <InputGroupInput id="issued-key" readOnly value={secret} className="font-mono" />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-sm"
                  aria-label="Schlüssel kopieren"
                  onClick={() => void copy(secret)}
                >
                  <Copy />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <Button className="self-start" size="sm" variant="outline" onClick={() => setSecret(undefined)}>
              Schließen
            </Button>
          </Field>
        ) : null}
        <Table aria-label="API-Schlüssel">
          <TableHeader>
            <TableRow>
              {["Name", "Berechtigung", "Erstellt", "Zuletzt verwendet", "Aktion"].map((label) => (
                <TableHead key={label}>{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.map((key) => (
              <TableRow key={key.id}>
                <TableCell>
                  <span className="block font-semibold">{key.name}</span>
                  {key.start ? <span className="font-mono text-xs text-muted-foreground">{key.start}…</span> : null}
                </TableCell>
                <TableCell>{scopes[key.scope]}</TableCell>
                <TableCell>{formatDateTime(key.createdAt)}</TableCell>
                <TableCell>{key.lastUsedAt ? formatDateTime(key.lastUsedAt) : "–"}</TableCell>
                <TableCell>
                  <ConfirmButton
                    label="Widerrufen"
                    title={"„" + key.name + "“ widerrufen?"}
                    description="Das Fachverfahren kann diesen Schlüssel danach nicht mehr verwenden."
                    onConfirm={() => void revoke(key.id)}
                  />
                </TableCell>
              </TableRow>
            ))}
            {keys.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5}>Keine aktiven API-Schlüssel.</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function McpAccess({ grants }: { grants: Access["grants"] }) {
  const router = useRouter();
  const endpoint = new URL("api/mcp", document.baseURI).href;

  async function revoke(grantId: string) {
    try {
      const response = await api.api.v1.admin["mcp-access"][":grantId"].$delete({ param: { grantId } });
      if (!response.ok) throw new Error("MCP revocation failed");
      toast.add({ type: "success", title: "MCP-Zugriff entzogen" });
      await router.invalidate();
    } catch {
      toast.add({ type: "error", title: "MCP-Zugriff konnte nicht entzogen werden" });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">MCP-Zugänge</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="mcp-url">MCP-Adresse</FieldLabel>
          <InputGroup>
            <InputGroupInput id="mcp-url" className="font-mono" value={endpoint} readOnly />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-sm"
                aria-label="MCP-Adresse kopieren"
                onClick={() => void copy(endpoint)}
              >
                <Copy />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <Table aria-label="MCP-Freigaben">
          <TableHeader>
            <TableRow>
              {["Anwendung", "Konto", "Scopes", "Freigegeben", "Aktion"].map((label) => (
                <TableHead key={label}>{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grants.map((grant) => (
              <TableRow key={grant.id}>
                <TableCell className="whitespace-normal">{grant.clientName ?? grant.clientId}</TableCell>
                <TableCell>{grant.userName}</TableCell>
                <TableCell className="whitespace-normal">{grant.scopes.join(", ")}</TableCell>
                <TableCell>{formatDateTime(grant.createdAt)}</TableCell>
                <TableCell>
                  <ConfirmButton
                    label="Zugriff entziehen"
                    title={"MCP-Zugriff für " + grant.userName + " entziehen?"}
                    description="Die Anwendung braucht für dieses Konto eine neue OAuth-Freigabe."
                    onConfirm={() => void revoke(grant.id)}
                  />
                </TableCell>
              </TableRow>
            ))}
            {grants.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5}>Keine MCP-Freigaben vorhanden.</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function VerwaltungZugaengePage() {
  const { keys, grants, dms } = useAccess();

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Zugänge</h1>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Anmeldewege</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-1">
            <li>Single Sign-on (OIDC)</li>
            {dms.adapter === "dvelop" ? <li>d.velop Silent SSO</li> : null}
          </ul>
        </CardContent>
      </Card>
      <ApiKeys keys={keys} />
      <McpAccess grants={grants} />
    </>
  );
}
