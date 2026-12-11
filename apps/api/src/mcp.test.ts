import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "@neoreport/shared/env";
import { $ } from "bun";
import { app } from "./app";
import { mcpResource } from "./auth";
import { mcpHandler } from "./mcp";
import { type TemplateRepo, loadTemplateRepo } from "./templates";

type ToolResult = {
  isError?: boolean;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
};

const origin = new URL(mcpResource).origin;
const alice = { userId: "user-alice", name: "Alice", email: "alice@example.test" };
const bob = { userId: "user-bob", name: "Bob", email: "bob@example.test" };
const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let workDir: string;
let remote: string;
let repo: TemplateRepo;
let handler: ReturnType<typeof mcpHandler>;

async function rpc(method: string, params: Record<string, unknown> = {}, user = alice) {
  const response = await handler.fetch(
    new Request(mcpResource, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    {
      authInfo: { token: "test", clientId: "test", scopes: [], extra: user },
    },
  );
  expect(response.status).toBe(200);
  const body = await response.text();
  const message = JSON.parse(body.startsWith("{") ? body : body.split("\ndata: ")[1]!.split("\n")[0]!);
  if (message.error) throw new Error(message.error.message);
  return message.result;
}

async function call(name: string, args: Record<string, unknown>, user = alice): Promise<ToolResult> {
  return rpc("tools/call", { name, arguments: args }, user);
}

async function callJson(name: string, args: Record<string, unknown>, user = alice) {
  const result = await call(name, args, user);
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0]!.text!);
}

async function callError(name: string, args: Record<string, unknown>, user = alice): Promise<string> {
  const result = await call(name, args, user);
  expect(result.isError).toBe(true);
  return result.content.map(({ text }) => text).join("\n");
}

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-mcp-"));
  remote = join(workDir, "remote.git");
  await $`git clone --quiet --bare ${parseEnv({}).GIT_REPO_URL} ${remote}`;
  const env = parseEnv({ GIT_REPO_URL: remote });
  repo = await loadTemplateRepo(env, join(workDir, "repo"));
  handler = mcpHandler(env);
}, 60_000);

afterAll(() => rm(workDir, { recursive: true, force: true }));

describe("MCP authorization", () => {
  test("POST /api/mcp without a token points to the protected resource metadata", async () => {
    const response = await app.request("/api/mcp", { method: "POST", body: "{}" });

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`,
    );
  });

  test("POST /api/mcp rejects bodies larger than 1 MiB", async () => {
    const response = await app.request("/api/mcp", { method: "POST", body: "x".repeat(1024 * 1024 + 1) });

    expect(response.status).toBe(413);
  });

  test("serves RFC 9728 protected resource metadata", async () => {
    const response = await app.request("/.well-known/oauth-protected-resource/api/mcp");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      resource: mcpResource,
      authorization_servers: [`${origin}/api/auth`],
    });
  });

  test("serves RFC 8414 authorization server metadata with CIMD", async () => {
    const response = await app.request("/.well-known/oauth-authorization-server/api/auth");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      issuer: `${origin}/api/auth`,
      authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
      token_endpoint: `${origin}/api/auth/oauth2/token`,
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
    });
  });
});

describe("MCP tools", () => {
  test("initialize and tools/list describe the server", async () => {
    const initialized = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    const { tools } = await rpc("tools/list");

    expect(initialized.serverInfo.name).toBe("neoreport");
    expect(tools.map(({ name }: { name: string }) => name).toSorted()).toEqual([
      "commit_project_branch",
      "create_project_branch",
      "diff_project_branch",
      "get_template",
      "list_templates",
      "preview_template",
      "read_repo_file",
      "validate_payload",
      "write_template_file",
    ]);
  });

  test("list_templates returns the catalog with commit and Typst version", async () => {
    expect(await callJson("list_templates", {})).toMatchObject({
      commitSha: repo.commitSha,
      typstVersion: "0.14.2",
      templates: expect.arrayContaining([expect.objectContaining({ id: "rechnung", title: "Rechnung" })]),
    });
  });

  test("get_template returns schema, source and example", async () => {
    const template = await callJson("get_template", { templateId: "rechnung" });

    expect(template.schema).toMatchObject({ title: "Rechnung", type: "object" });
    expect(template.main).toContain("sys.inputs");
    expect(template.example).toMatchObject({ kunde: expect.any(Object) });
    expect(await callError("get_template", { templateId: "gibt-es-nicht" })).toContain("Unknown template");
  });

  test("read_repo_file reads tracked text files only", async () => {
    expect((await call("read_repo_file", { path: "templates/rechnung/main.typ" })).content[0]!.text).toContain(
      "sys.inputs",
    );
    const errors = await Promise.all(
      [
        "../remote.git/config",
        "templates/../../remote.git/config",
        "/etc/passwd",
        ".github/workflows/ci.yml",
        "templates/rechnung/.hidden",
        ".git/config",
        "fonts/FiraSans-Regular.ttf",
      ].map((path) => callError("read_repo_file", { path })),
    );
    expect(errors).toEqual([
      "Invalid path ../remote.git/config",
      "Invalid path templates/../../remote.git/config",
      "Invalid path /etc/passwd",
      "Invalid path .github/workflows/ci.yml",
      "Invalid path templates/rechnung/.hidden",
      "Invalid path .git/config",
      "Not a text file: fonts/FiraSans-Regular.ttf",
    ]);
  });

  test("validate_payload reports schema errors", async () => {
    const example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();

    expect(await callJson("validate_payload", { templateId: "rechnung", payload: example })).toEqual({
      valid: true,
      errors: [],
    });
    expect(await callJson("validate_payload", { templateId: "rechnung", payload: { kunde: {} } })).toMatchObject({
      valid: false,
      errors: expect.arrayContaining([
        { property: ".kunde.name", message: "must have required property 'Firma oder Name'" },
      ]),
    });
  });

  test("preview_template compiles the example as PNG image blocks and checks PDF/A-3b", async () => {
    const result = await call("preview_template", { templateId: "rechnung", pdfStandardCheck: true });

    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toContain("PDF/A-3b: ok");
    expect(result.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(result.content[1]!.data!, "base64").subarray(0, 8)).toEqual(pngMagic);
  }, 60_000);

  test("preview_template rejects payloads larger than the 100 KiB CLI limit", async () => {
    const example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
    const oversized = { ...example, konditionen: { ...example.konditionen, bemerkung: "x".repeat(110 * 1024) } };

    expect(await callError("preview_template", { templateId: "rechnung", payload: oversized })).toContain("100 KiB");
  });

  test("project branch tools isolate users, hide git remotes from Typst, and preview PNGs", async () => {
    const branch = "mcp/notiz";
    await callJson("create_project_branch", { branch });
    const write = (path: string, content: string) =>
      callJson("write_template_file", { branch, path: `templates/notiz/${path}`, content });
    await write(
      "schema.json",
      JSON.stringify({
        title: "Notiz",
        type: "object",
        required: ["titel"],
        properties: { titel: { type: "string" } },
      }),
    );
    await write("example.json", JSON.stringify({ titel: "Hallo" }));
    await write("main.typ", "#let data = json(bytes(sys.inputs.payload))\n= #data.titel\n");

    expect((await callJson("list_templates", { branch })).templates).toContainEqual({ id: "notiz", title: "Notiz" });
    expect((await callJson("list_templates", {})).templates).not.toContainEqual({ id: "notiz", title: "Notiz" });
    expect(await callError("list_templates", { branch }, bob)).toContain("Unknown project branch");
    expect(await callJson("validate_payload", { branch, templateId: "notiz", payload: {} })).toMatchObject({
      valid: false,
    });
    const preview = await call("preview_template", { branch, templateId: "notiz", payload: { titel: "Vorschau" } });
    expect(preview.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(preview.content[1]!.data!, "base64").subarray(0, 8)).toEqual(pngMagic);

    await write("main.typ", '#panic(read("/.git/config"))\n');
    const leaked = await callError("preview_template", { branch, templateId: "notiz" });
    expect(leaked).toContain("panicked");
    expect(leaked).not.toContain(remote);

    const { status, diff } = await callJson("diff_project_branch", { branch });
    expect(status).toContain("templates/notiz/main.typ");
    expect(diff).toContain('+#panic(read("/.git/config"))');
    expect(await callError("read_repo_file", { branch, path: "../../repo" })).toContain("Invalid path");
  }, 60_000);
});
