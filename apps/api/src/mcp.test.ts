import { cloneDemo, demoSource } from "./test-source";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { $ } from "bun";
import { app } from "./app";
import { mcpResource } from "./auth";
import { AccessGroups } from "./template-access";
import { mcpHandler } from "./mcp";
import { projectBranchDir } from "./mcp-branch";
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
const access = new AccessGroups();
access.include("hr", "manual");
let handler: ReturnType<typeof mcpHandler>;

async function rpc(method: string, params: Record<string, unknown> = {}, user = alice) {
  const response = await handler.fetch(
    new Request(mcpResource, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    {
      authInfo: { token: "test", clientId: "test", scopes: [], extra: { ...user, groups: access } },
    },
  );
  expect(response.status).toBe(200);
  const body = await response.text();
  const message = JSON.parse(body.startsWith("{") ? body : body.split("\ndata: ")[1]!.split("\n")[0]!);
  if (message.error) throw new Error(message.error.message);
  return message.result;
}

async function call(name: string, args: Record<string, unknown>, user = alice): Promise<ToolResult> {
  return rpc("tools/call", { name, arguments: { templateRepoId: demoSource.id, ...args } }, user);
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
  const { url } = await cloneDemo(join(workDir, "source"));
  await $`git clone --quiet --bare ${url} ${remote}`;

  repo = await loadTemplateRepo({ ...demoSource, url: remote }, join(workDir, "repo"));
  repo.access.clear();
  repo.access.set("access.json", { hr: ["edit"] });
  handler = mcpHandler();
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
      "delete_template_file",
      "diff_project_branch",
      "edit_template_file",
      "get_template",
      "list_repo_files",
      "list_repositories",
      "list_templates",
      "preview_template",
      "read_repo_file",
      "submit_project_branch",
      "validate_payload",
      "write_template_file",
    ]);
    expect(initialized.instructions).toContain("Each template directory contains main.typ");
    expect(tools.filter((tool: { title?: string }) => !tool.title)).toEqual([]);
    const readOnly = { readOnlyHint: true };
    expect(
      Object.fromEntries(
        tools.map(({ name, annotations }: { name: string; annotations: unknown }) => [name, annotations]),
      ),
    ).toEqual({
      list_repositories: readOnly,
      list_templates: readOnly,
      get_template: readOnly,
      list_repo_files: readOnly,
      read_repo_file: readOnly,
      validate_payload: readOnly,
      preview_template: readOnly,
      diff_project_branch: readOnly,
      create_project_branch: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      write_template_file: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      edit_template_file: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      delete_template_file: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      submit_project_branch: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      commit_project_branch: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    });
  });

  test("requires edit at the published path, even if a draft grants access", async () => {
    const branch = "mcp/no-edit";
    await callJson("create_project_branch", { branch });
    const path = "templates/rechnung/main.typ";
    await callJson("write_template_file", { branch, path, content: "Draft" });
    repo.access.set("templates/rechnung/access.json", { hr: ["use"] });
    try {
      const list = await callJson("list_templates", { branch });
      expect(list.templates.some((item: { id: string }) => item.id === "rechnung")).toBeFalse();
      await Promise.all(
        Object.entries({
          get_template: { templateId: "rechnung" },
          read_repo_file: { path },
          write_template_file: { path, content: "Updated" },
          preview_template: { templateId: "rechnung" },
        }).map(async ([name, args]) => {
          expect(await callError(name, { ...args, branch })).toMatch(/Forbidden|Unknown template/);
        }),
      );
      expect(await callError("diff_project_branch", { branch })).toMatch(/Forbidden/);
      expect(await callError("commit_project_branch", { branch, message: "Draft" })).toMatch(/Forbidden/);
    } finally {
      repo.access.delete("templates/rechnung/access.json");
    }
  }, 60_000);

  test("list_repo_files lists the published files, filters by directory and truncates", async () => {
    const all = await callJson("list_repo_files", {});
    expect(all.files).toContain("templates/rechnung/main.typ");
    expect(all.total).toBe(all.files.length);
    expect(all.note).toBeUndefined();

    expect(await callJson("list_repo_files", { path: "templates/rechnung" })).toEqual({
      files: all.files.filter((path: string) => path.startsWith("templates/rechnung/")),
      total: all.files.filter((path: string) => path.startsWith("templates/rechnung/")).length,
    });
    expect(await callJson("list_repo_files", { path: "templates/gibt-es-nicht" })).toEqual({
      files: [],
      total: 0,
      note: "No files under templates/gibt-es-nicht, list the repository without path",
    });

    const branch = "mcp/viele";
    await callJson("create_project_branch", { branch });
    const dir = await projectBranchDir(repo, alice.userId, branch);
    await Promise.all(Array.from({ length: 200 }, (_, index) => Bun.write(join(dir, `viele/${index}.md`), "x")));
    const truncated = await callJson("list_repo_files", { branch });
    expect(truncated.files).toHaveLength(200);
    expect(truncated.total).toBe(all.total + 200);
    expect(truncated.note).toBe(`Showing 200 of ${all.total + 200} files, pass path to narrow the listing`);
  }, 60_000);

  test("edit_template_file and delete_template_file change a project branch", async () => {
    const branch = "mcp/bearbeiten";
    await callJson("create_project_branch", { branch });
    const path = "templates/rechnung/main.typ";
    const original = (await call("read_repo_file", { branch, path })).content[0]!.text!;
    const line = original.split("\n").find((text) => text.trim() && original.split(text).length === 2)!;

    expect(await callJson("edit_template_file", { branch, path, old_text: line, new_text: "// geändert" })).toEqual({
      branch,
      path,
    });
    const edited = (await call("read_repo_file", { branch, path })).content[0]!.text!;
    expect(edited).toBe(original.replace(line, "// geändert"));

    expect(await callError("edit_template_file", { branch, path, old_text: "gibt-es-nicht", new_text: "" })).toContain(
      "old_text matches 0 times",
    );
    expect(await callError("edit_template_file", { branch, path, old_text: "\n", new_text: "" })).toContain(
      "read_repo_file",
    );
    const schemaPath = "templates/rechnung/schema.json";
    const schema = (await call("read_repo_file", { branch, path: schemaPath })).content[0]!.text!;
    expect(
      await callError("edit_template_file", { branch, path: schemaPath, old_text: schema, new_text: "{" }),
    ).toContain("Invalid JSON");
    expect((await call("read_repo_file", { branch, path: schemaPath })).content[0]!.text).toBe(schema);
    expect((await call("read_repo_file", { branch, path })).content[0]!.text).toBe(edited);

    expect(await callJson("delete_template_file", { branch, path: "templates/rechnung/example.json" })).toEqual({
      branch,
      path: "templates/rechnung/example.json",
    });
    expect((await callJson("diff_project_branch", { branch })).status).toContain("D  templates/rechnung/example.json");
    expect((await callJson("list_repo_files", { branch, path: "templates/rechnung" })).files).not.toContain(
      "templates/rechnung/example.json",
    );
    expect(await callError("delete_template_file", { branch, path: "templates/rechnung/example.json" })).toBe(
      "Not found: templates/rechnung/example.json, see list_repo_files for existing files",
    );
    expect(await callError("delete_template_file", { branch, path: "../remote.git/config" })).toContain("Invalid path");
    expect(await callError("list_repo_files", { branch }, bob)).toContain("Unknown project branch");
  }, 60_000);

  test("list_templates returns the catalog with commit and Typst version", async () => {
    expect(await callJson("list_templates", {})).toMatchObject({
      commitSha: repo.commitSha,
      typstVersion: "0.14.2",
      templates: expect.arrayContaining([
        expect.objectContaining({ id: "rechnung", path: "templates/rechnung", title: "Rechnung" }),
      ]),
    });
  });

  test("get_template returns schema, source and example as one text block per file", async () => {
    const result = await call("get_template", { templateId: "rechnung" });
    const files = ["schema.json", "main.typ", "example.json"].map((name) => `templates/rechnung/${name}`);

    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual(
      await Promise.all(
        files.map(async (path) => ({ type: "text", text: `${path}\n${await Bun.file(join(repo.dir, path)).text()}` })),
      ),
    );
    expect(await callError("get_template", { templateId: "gibt-es-nicht" })).toContain("Unknown template");
  });

  test("get_template marks a missing example.json", async () => {
    const branch = "mcp/ohne-beispiel";
    await callJson("create_project_branch", { branch });
    await callJson("delete_template_file", { branch, path: "templates/rechnung/example.json" });

    const result = await call("get_template", { branch, templateId: "rechnung" });

    expect(result.content.map(({ text }) => text!.split("\n")[0])).toEqual([
      "templates/rechnung/schema.json",
      "templates/rechnung/main.typ",
      "templates/rechnung/example.json",
    ]);
    expect(result.content[2]!.text).toBe("templates/rechnung/example.json\n(file does not exist)");
  }, 60_000);

  test("audits draft access against the published commit", async () => {
    const branch = "mcp/audit";
    await callJson("create_project_branch", { branch });
    await callJson("write_template_file", { branch, path: "templates/rechnung/notiz.md", content: "Draft" });
    await callJson("commit_project_branch", { branch, message: "Add note" });
    access.decisions.clear();
    await callJson("list_templates", { branch });
    expect([...access.decisions.values()]).toMatchObject([{ folder: null, commit: repo.commitSha }]);
    await call("get_template", { branch, templateId: "rechnung" });
    expect([...access.decisions.values()]).toContainEqual(
      expect.objectContaining({
        commit: repo.commitSha,
        folder: "templates/rechnung",
        action: "edit",
        sources: { hr: ["manual"] },
      }),
    );
  }, 60_000);

  test("create_project_branch resumes an existing working copy unchanged", async () => {
    const branch = "mcp/fortsetzen";
    const created = await callJson("create_project_branch", { branch });
    await callJson("write_template_file", { branch, path: "templates/rechnung/notiz.md", content: "Offen\n" });

    expect(await callJson("create_project_branch", { branch })).toEqual({ ...created, resumed: true });
    expect((await callJson("diff_project_branch", { branch })).status).toBe("A  templates/rechnung/notiz.md\n");
  }, 60_000);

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
      errors: expect.arrayContaining([{ property: ".kunde.name", message: "must have required property 'name'" }]),
    });
  });

  test.each(["/templates/brief/main.typ", "/templates/rechnung/private/main.typ", "/access.json"])(
    "keeps %s out of a draft preview",
    async (target) => {
      const branch = "mcp/isolated-" + crypto.randomUUID();
      await callJson("create_project_branch", { branch });
      const dir = await projectBranchDir(repo, alice.userId, branch);
      await Bun.write(join(dir, "templates/rechnung/private/main.typ"), "Private");
      await Bun.write(join(dir, "templates/rechnung/private/schema.json"), '{"x-template-id":"private"}');
      await Bun.write(join(dir, "access.json"), '{"grants":{}}');
      const path = "templates/rechnung/main.typ";

      await callJson("write_template_file", { branch, path, content: `#panic(read("${target}"))` });
      const error = await callError("preview_template", { branch, templateId: "rechnung" });
      expect(error).toContain("file not found");
      expect(error).not.toContain("panicked");
    },
    60_000,
  );

  test("preview_template compiles the example as page text and PNG blocks and checks PDF/A-3b", async () => {
    const result = await call("preview_template", { templateId: "rechnung", pdfStandardCheck: true });

    expect(result.isError).toBeFalsy();
    expect(result.content.map(({ type }) => type)).toEqual(["text", "text", "image"]);
    expect(result.content[0]!.text).toBe("1 page(s)\nPDF/A-3b: ok\nPDF/UA-1: ok");
    expect(result.content[1]!.text).toStartWith("[page 1/1]\n");
    expect(result.content[1]!.text).toContain("Gesamtbetrag");
    expect(result.content[2]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(result.content[2]!.data!, "base64").subarray(0, 8)).toEqual(pngMagic);
  }, 60_000);

  test("preview_template applies overrides to the example and names what PDF/UA-1 misses", async () => {
    const branch = "mcp/variante";
    await callJson("create_project_branch", { branch });
    const path = "templates/rechnung/main.typ";
    const content = '#sys.inputs.payload\n#image("/packages/corp/design/0.1.0/logo.svg")\n';
    await callJson("write_template_file", { branch, path, content });
    const args = { branch, templateId: "rechnung", pdfStandardCheck: true };
    const { kunde } = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();

    const overrides = { kunde: { name: "Variante AG", kundennummer: null } };
    const result = await call("preview_template", { ...args, overrides });

    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toContain("PDF/A-3b: ok\nPDF/UA-1: typst compile failed for rechnung: error:");
    expect(result.content[0]!.text).toContain("missing alt text");
    const text = result.content[1]!.text!;
    expect(text).toContain("Variante AG");
    expect(text).toContain(kunde.ort);
    expect(kunde.kundennummer).toBeString();
    expect(text).not.toContain("kundennummer");

    const invalid = await callError("preview_template", { ...args, overrides: { kunde: { name: null } } });
    expect(JSON.parse(invalid).errors).toEqual([
      { property: ".kunde.name", message: "must have required property 'name'" },
    ]);
  }, 60_000);

  test("preview_template returns text before the image of each page", async () => {
    const branch = "mcp/seiten";
    await callJson("create_project_branch", { branch });
    await callJson("write_template_file", {
      branch,
      path: "templates/rechnung/main.typ",
      content: "Erste Seite\n#pagebreak()\nZweite Seite\n",
    });

    const result = await call("preview_template", { branch, templateId: "rechnung" });

    expect(result.content.map(({ type }) => type)).toEqual(["text", "text", "image", "text", "image"]);
    expect(result.content[0]!.text).toBe("2 page(s)");
    expect(result.content[1]!.text).toStartWith("[page 1/2]\n");
    expect(result.content[1]!.text).toContain("Erste Seite");
    expect(result.content[3]!.text).toStartWith("[page 2/2]\n");
    expect(result.content[3]!.text).toContain("Zweite Seite");
  }, 60_000);

  test("preview_template reports compile errors with repository-relative paths", async () => {
    const branch = "mcp/kaputt";
    await callJson("create_project_branch", { branch });
    await callJson("write_template_file", {
      branch,
      path: "templates/rechnung/main.typ",
      content: "#text(gibt-es-nicht: 1)[x]\n",
    });

    const error = await callError("preview_template", { branch, templateId: "rechnung" });

    expect(error).toContain("unexpected argument");
    expect(error).toContain(" templates/rechnung/main.typ:1:");
    expect(error).not.toContain("<stdin>");
    expect(error).not.toContain(basename(workDir));
    expect(error).not.toContain(alice.userId);

    await callJson("write_template_file", {
      branch,
      path: "templates/rechnung/main.typ",
      content: '#image("/fehlt.png")\n',
    });
    const missing = await callError("preview_template", { branch, templateId: "rechnung" });

    expect(missing).toContain("file not found (searched at /fehlt.png)");
    expect(missing).not.toContain(basename(workDir));
    expect(missing).not.toContain(alice.userId);
  }, 60_000);

  test("preview_template rejects payloads larger than the 100 KiB CLI limit", async () => {
    const example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
    const oversized = { ...example, konditionen: { ...example.konditionen, bemerkung: "x".repeat(110 * 1024) } };

    expect(await callError("preview_template", { templateId: "rechnung", payload: oversized })).toContain("100 KiB");
  });

  test("project branch tools find and preview nested templates and isolate users", async () => {
    const branch = "mcp/notiz";
    const templateId = "26f8b718-386b-418d-a0ee-99eaacec9990";
    const directory = "templates/50/Hilfe zur Pflege/Bußgeldbescheid";
    await callJson("create_project_branch", { branch });
    const write = (name: string, content: string) =>
      callJson("write_template_file", { branch, path: `${directory}/${name}`, content });
    await write(
      "schema.json",
      JSON.stringify({
        "x-template-id": templateId,
        title: "Notiz",
        type: "object",
        required: ["titel"],
        properties: { titel: { type: "string" } },
      }),
    );
    await write("example.json", JSON.stringify({ titel: "Hallo" }));
    await write("main.typ", "#let data = json(bytes(sys.inputs.payload))\n= #data.titel\n");

    const catalogEntry = { id: templateId, path: directory, title: "Notiz" };
    expect((await callJson("list_templates", { branch })).templates).toContainEqual(catalogEntry);
    expect((await callJson("list_templates", {})).templates).not.toContainEqual(catalogEntry);
    expect(await callError("list_templates", { branch }, bob)).toContain("Unknown project branch");
    const files = ["schema.json", "main.typ", "example.json"].map((name) => `${directory}/${name}`);
    expect(
      (await call("get_template", { branch, templateId })).content.map(({ text }) => text!.split("\n")[0]),
    ).toEqual(files);
    expect(await callJson("list_repo_files", { branch, path: directory })).toEqual({
      files: files.toSorted(),
      total: 3,
    });
    expect((await call("read_repo_file", { branch, path: `${directory}/example.json` })).content[0]!.text).toBe(
      '{"titel":"Hallo"}',
    );
    expect(await callJson("validate_payload", { branch, templateId, payload: {} })).toMatchObject({
      valid: false,
    });
    const preview = await call("preview_template", { branch, templateId });
    expect(preview.content[1]!.text).toContain("Hallo");
    expect(preview.content[2]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(preview.content[2]!.data!, "base64").subarray(0, 8)).toEqual(pngMagic);

    await write("main.typ", '#panic(read("/.git/config"))\n');
    const leaked = await callError("preview_template", { branch, templateId });
    expect(leaked).toContain("file not found");
    expect(leaked).not.toContain("panicked");
    expect(leaked).not.toContain(remote);

    const { status, diff } = await callJson("diff_project_branch", { branch });
    expect(status).toContain("/main.typ");
    expect(diff).toContain('+#panic(read("/.git/config"))');
    expect(await callError("read_repo_file", { branch, path: "../../repo" })).toContain("Invalid path");
  }, 60_000);
});
