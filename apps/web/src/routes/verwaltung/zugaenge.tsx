import { Bot, Copy, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { appBase } from "@/lib/api";
import { formatDate, formatRelative } from "@/lib/format";
import { agents, apiKeys, createApiKey, keyScopes, loginProviders, mcpUrl, type ApiKey } from "@/mock/verwaltung";

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({ type: "success", title: `${what} kopiert` });
  } catch {
    toast.add({
      type: "error",
      title: "Kopieren nicht möglich",
      description: "Der Browser erlaubt keinen Zugriff auf die Zwischenablage. Markiere den Text und kopiere von Hand.",
    });
  }
}

function NewKeyForm({
  onCreate,
  onCancel,
}: {
  onCreate: (name: string, scope: ApiKey["scope"]) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKey["scope"]>(keyScopes[0]);
  const [invalid, setInvalid] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);

  return (
    <form
      className="flex flex-wrap items-start gap-3 rounded-lg bg-secondary p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) {
          setInvalid(true);
          nameInput.current?.focus();
          return;
        }
        onCreate(name.trim(), scope);
      }}
    >
      <Field data-invalid={invalid || undefined} className="flex-[1_1_14rem]">
        <FieldLabel htmlFor="key-name">Wofür ist der Schlüssel?</FieldLabel>
        <Input
          ref={nameInput}
          id="key-name"
          autoFocus
          placeholder="z. B. Fachverfahren Ordnungsamt"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "key-name-error" : undefined}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (event.target.value.trim()) setInvalid(false);
          }}
        />
        {invalid ? <FieldError id="key-name-error">Gib an, wofür der Schlüssel ist.</FieldError> : null}
      </Field>
      <Field className="flex-[1_1_14rem]">
        <FieldLabel htmlFor="key-scope">Darf</FieldLabel>
        <NativeSelect
          id="key-scope"
          className="w-full"
          value={scope}
          onChange={(event) => setScope(keyScopes.find((entry) => entry === event.target.value) ?? keyScopes[0])}
        >
          {keyScopes.map((entry) => (
            <NativeSelectOption key={entry} value={entry}>
              {entry}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <div className="flex basis-full gap-2">
        <Button type="submit" size="lg">
          Erstellen
        </Button>
        <Button type="button" variant="outline" size="lg" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

function ApiKeysSection() {
  const [keys, setKeys] = useState(apiKeys);
  const [mode, setMode] = useState<"idle" | "form" | { name: string; secret: string }>("idle");

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">API-Schlüssel für Fachverfahren</h2>
          </CardTitle>
          <CardDescription>
            Dokumente erzeugen über <span className="font-mono text-foreground">POST /render</span>.{" "}
            <a
              href={`${appBase}api/docs`}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-primary hover:underline"
            >
              API-Dokumentation öffnen
            </a>
          </CardDescription>
        </div>
        {mode === "idle" ? (
          <Button variant="outline" size="lg" onClick={() => setMode("form")}>
            <Plus data-icon="inline-start" />
            Schlüssel erstellen
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {mode === "form" ? (
          <NewKeyForm
            onCancel={() => setMode("idle")}
            onCreate={(name, scope) => {
              const { key, secret } = createApiKey(name, scope);
              setKeys((previous) => [...previous, key]);
              setMode({ name, secret });
            }}
          />
        ) : null}
        {typeof mode === "object" ? (
          <div role="status" className="flex flex-col gap-3 rounded-lg bg-warning/10 p-4">
            <p className="font-semibold">Schlüssel für „{mode.name}“ erstellt. Er wird nur jetzt angezeigt.</p>
            <div className="flex flex-wrap gap-2">
              <code className="flex-[1_1_20rem] rounded-lg bg-background px-3 py-2 font-mono text-sm break-all ring-1 ring-warning/30">
                {mode.secret}
              </code>
              <Button variant="outline" size="lg" onClick={() => void copy(mode.secret, "Schlüssel")}>
                <Copy data-icon="inline-start" />
                Kopieren
              </Button>
              <Button size="lg" onClick={() => setMode("idle")}>
                Fertig
              </Button>
            </div>
          </div>
        ) : null}
        <Table aria-label="API-Schlüssel">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Darf</TableHead>
              <TableHead>Zuletzt genutzt</TableHead>
              <TableHead>Erstellt</TableHead>
              <TableHead>
                <span className="sr-only">Aktion</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                  Keine aktiven Schlüssel.
                </TableCell>
              </TableRow>
            ) : null}
            {keys.map((key) => (
              <TableRow key={key.id}>
                <TableCell>
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold">{key.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">nr_…{key.suffix}</span>
                  </span>
                </TableCell>
                <TableCell>{key.scope}</TableCell>
                <TableCell>{key.lastUsedAt ? formatRelative(key.lastUsedAt) : "noch nie"}</TableCell>
                <TableCell>{formatDate(key.createdAt)}</TableCell>
                <TableCell className="text-right">
                  <ConfirmButton
                    label="Widerrufen"
                    title={`Schlüssel „${key.name}“ widerrufen?`}
                    description="Anfragen mit diesem Schlüssel werden sofort abgelehnt. Das lässt sich nicht rückgängig machen."
                    onConfirm={() => {
                      setKeys((previous) => previous.filter((entry) => entry.id !== key.id));
                      toast.add({ type: "success", title: "Schlüssel widerrufen", description: key.name });
                    }}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function AgentsSection() {
  const [revoked, setRevoked] = useState<string[]>([]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-bold tracking-tight">KI-Agents</h2>
        </CardTitle>
        <CardDescription>
          Agents wie Claude Code oder Cursor pflegen Vorlagen und Textbausteine über den MCP-Server, angemeldet mit dem
          Konto der Person.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="mcp-url">Adresse des MCP-Servers</FieldLabel>
          <InputGroup>
            <InputGroupInput id="mcp-url" readOnly value={mcpUrl} className="font-mono" />
            <InputGroupAddon align="inline-end">
              <InputGroupButton onClick={() => void copy(mcpUrl, "Adresse")}>
                <Copy data-icon="inline-start" />
                Kopieren
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <p className="rounded-lg bg-secondary p-3 text-sm">
          Agents arbeiten nur auf eigenen Branches. Auf <span className="font-mono">main</span> kommt nichts ohne Merge
          Request, bestandene PDF/A-Prüfung und Freigabe der Fachverantwortlichen.
        </p>
        <ItemGroup>
          {agents.map((agent) => (
            <Item key={agent.id} variant="outline">
              <ItemMedia variant="icon">
                <Bot />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  {agent.name} für {agent.person}
                </ItemTitle>
                <ItemDescription>
                  {agent.scope}, aktiv {formatRelative(agent.lastSeenAt)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                {revoked.includes(agent.id) ? (
                  <Badge variant="secondary">Zugriff entzogen</Badge>
                ) : (
                  <ConfirmButton
                    label="Zugriff entziehen"
                    title={`${agent.name} für ${agent.person} den Zugriff entziehen?`}
                    description={`Der Agent kann danach keine Branches mehr anlegen. ${agent.person} kann ihn neu verbinden.`}
                    onConfirm={() => {
                      setRevoked((previous) => [...previous, agent.id]);
                      toast.add({
                        type: "success",
                        title: "Zugriff entzogen",
                        description: `${agent.name} für ${agent.person}`,
                      });
                    }}
                  />
                )}
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      </CardContent>
    </Card>
  );
}

export function VerwaltungZugaengePage() {
  return (
    <>
      <header className="flex max-w-2xl flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight">Zugänge</h1>
        <p className="text-muted-foreground">Wie Menschen, Fachverfahren und KI-Agents auf diese Instanz zugreifen.</p>
      </header>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-bold tracking-tight">Anmeldung</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ItemGroup>
            {loginProviders.map((provider) => (
              <Item key={provider.name} variant="outline">
                <ItemContent>
                  <ItemTitle>{provider.name}</ItemTitle>
                  <ItemDescription>{provider.description}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Badge variant="success">Aktiv</Badge>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </CardContent>
      </Card>
      <ApiKeysSection />
      <AgentsSection />
    </>
  );
}
