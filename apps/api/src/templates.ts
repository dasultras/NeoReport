import { cp, lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { type Binding, bindingsSchema } from "@neoreport/adapter-dvelop";
import type { TemplateSource } from "@neoreport/shared/env";
import { findSchemaDefinition, type RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { $ } from "bun";
import { z } from "@hono/zod-openapi";
import { oidcMembersKey, rulePath, type AccessRules } from "@neoreport/shared/access";
import { errorMessage } from "./errors";
import { type RemoteGit, redact, remoteGit } from "./git";
import { accessFile, validateGroups, readRule } from "./template-access";

export type Template = { id: string; path: string; title: string; description?: string; schema: RJSFSchema };
export type TemplateRepo = {
  source: TemplateSource;
  dir: string;
  commitSha: string;
  typstVersion: string;
  loadedAt: string;
  templates: Map<string, Template>;
  files: Set<string>;
  bindings: Map<string, Binding>;
  access: AccessRules;
  validator: ReturnType<typeof customizeValidator>;
};

// WHY: Typst receives the payload as one CLI argument, which Linux caps at 128 KiB
export const payloadMaxBytes = 100 * 1024;

// WHY: Typst attaches files only from source, so this wrapper adds the envelope and keeps templates unaware of it
const envelope = `
#let template = sys.inputs.template
#pdf.attach("payload.json", bytes(sys.inputs.payload), relationship: "data", mime-type: "application/json", description: "Formulardaten")
#pdf.attach("schema.json", read(template + "/schema.json", encoding: none), relationship: "supplement", mime-type: "application/schema+json", description: "Formularschema")
#pdf.attach("manifest.json", bytes(sys.inputs.manifest), relationship: "source", mime-type: "application/json", description: "Herkunft")
#include template + "/main.typ"
`;
// The last help block of an error in main.typ only points at the include above
const wrapperTrace = /help: [^\n]*\n +┌─ <stdin>:[\s\S]*?\n\n/g;

export const templatesDir = join(tmpdir(), "neoreport-templates", crypto.randomUUID());
export const templateRepos = new Map<string, TemplateRepo>();
export const loadErrors = new Map<string, string>();
const queues = new Map<string, Promise<void>>();
export const isLoading = (id: string) => queues.has(id);

export const reviewSha = z.string().regex(/^[a-f0-9]{40}$/);
const reviewBranch = (sha: string) => "neoreport/reviews/" + sha;
export const reviewRef = (sha: string) => "refs/heads/" + reviewBranch(sha);

export function sourceHash(source: { url: string; branch: string }) {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify([source.url, source.branch])).digest("hex");
}

export function loadTemplateRepo(
  source: TemplateSource,
  baseDir: string,
  knownGroups: ReadonlySet<string> = new Set([oidcMembersKey]),
): Promise<TemplateRepo> {
  const { id } = source;
  const previous = queues.get(id) ?? Promise.resolve();
  const next = previous.then(async () => {
    const dir = join(baseDir, id, crypto.randomUUID());
    const old = templateRepos.get(id);
    try {
      const git = await remoteGit(source, dirname(dir));
      await git("clone", ["--depth", "1", "--branch", source.branch, "--", source.url, dir]);
      await $`git -C ${dir} remote remove origin`.quiet();
      const repo = await scanTemplateRepo(dir, source);
      validateGroups(repo.access, knownGroups);
      templateRepos.set(id, repo);
      loadErrors.delete(id);
      return repo;
    } catch (error) {
      const reason = redact(errorMessage(error), source);
      templateRepos.delete(id);
      loadErrors.set(id, reason);
      await rm(dir, { recursive: true, force: true });
      // oxlint-disable-next-line preserve-caught-error -- The cause still contains the credentials.
      throw new Error(reason);
    } finally {
      if (old) setTimeout(() => void rm(old.dir, { recursive: true, force: true }), 60_000).unref();
    }
  });
  const done = () => {
    if (queues.get(id) === settled) queues.delete(id);
  };
  const settled: Promise<void> = next.then(done, done);
  queues.set(id, settled);
  return next;
}

export function accessFolders(repo: TemplateRepo) {
  const templates = new Map([...repo.templates.values()].map(({ path, id, title }) => [path, { id, title }]));
  const paths = new Set([""]);
  for (const file of [...repo.files, ...repo.access.keys()]) {
    if (!file.startsWith("templates/") && !repo.access.has(file)) continue;
    const parts = file.split("/");
    parts.pop();
    while (parts.length) {
      const path = parts.join("/");
      if (paths.has(path)) break;
      paths.add(path);
      parts.pop();
    }
  }
  return [...paths]
    .toSorted()
    .map((path) => ({ path, template: templates.get(path), grants: repo.access.get(rulePath(path)) ?? null }));
}

export async function fetchReview(repo: TemplateRepo, sha: string, dir: string, git: RemoteGit) {
  const work = join(dir, "review");
  await git("clone", ["--depth", "1", "--no-checkout", "--branch", reviewBranch(sha), "--", repo.source.url, work]);
  await $`git -C ${work} remote remove origin`.quiet();
  if ((await $`git -C ${work} rev-parse HEAD`.text()).trim() !== sha || templateRepos.get(repo.source.id) !== repo)
    return;
  return work;
}

export async function discardReview(repo: TemplateRepo, sha: string, dir: string) {
  const { source } = repo;
  const ref = reviewRef(sha);
  const git = await remoteGit(source, dir);
  const remote = await git("ls-remote", ["--refs", source.url, ref]);
  if (remote.split("\t")[0] === sha)
    await git("push", [`--force-with-lease=${ref}:${sha}`, source.url, ":" + ref], repo.dir);
}

async function readJson(dir: string, path: string) {
  try {
    return await Bun.file(join(dir, path)).json();
  } catch (error) {
    throw new Error(`Invalid JSON in ${path}: ${errorMessage(error)}`, { cause: error });
  }
}

const schemaMaps = new Set(["properties", "patternProperties", "dependencies", "dependentSchemas"]);
const withoutSchemas = new Set(["$defs", "definitions", "default", "examples", "const", "enum"]);

// INVARIANT: withoutInternal follows only properties, single-schema items and $ref, so x-internal anywhere else would reach the PDF
function rejectUnfilteredInternal(root: RJSFSchema): void {
  const visited = { filtered: new Set<unknown>(), unfiltered: new Set<unknown>() };
  type Mode = keyof typeof visited;
  function visit(value: unknown, path: string, mode: Mode) {
    if (!value || typeof value !== "object" || visited[mode].has(value)) return;
    visited[mode].add(value);
    const { $ref, ...siblings }: RJSFSchema = value;
    // WHY: the validator also follows a spelled-out $id, but the form and withoutInternal do not
    if ($ref && !$ref.startsWith("#")) throw new Error(`$ref must start with # at ${path}`);
    const target = $ref ? findSchemaDefinition($ref, root) : {};
    const node: RJSFSchema = { ...target, ...siblings };
    if (node["x-internal"] === true) {
      if (mode === "filtered") return;
      throw new Error(`x-internal is only supported in properties and items, not at ${path}`);
    }
    visitKeywords(node, path, mode);
    // WHY: withoutInternal lets keywords next to $ref replace those of its target
    visitKeywords(Object.fromEntries(Object.entries(target).filter(([key]) => key in siblings)), path, "unfiltered");
  }
  function visitKeywords(node: RJSFSchema, path: string, mode: Mode) {
    for (const [key, child] of Object.entries(node)) {
      if (withoutSchemas.has(key) || key.startsWith("x-")) continue;
      if (schemaMaps.has(key)) {
        const childMode = key === "properties" ? mode : "unfiltered";
        for (const [name, schema] of Object.entries(child ?? {})) visit(schema, `${path}/${key}/${name}`, childMode);
      } else visit(child, `${path}/${key}`, key === "items" && !Array.isArray(child) ? mode : "unfiltered");
    }
  }
  visit(root, "#", "filtered");
}

export async function scanTemplateRepo(dir: string, source: TemplateSource): Promise<TemplateRepo> {
  const files = new Set<string>();
  const policies: string[] = [];
  for (const entry of (await $`git -C ${dir} ls-files --stage -z`.text()).split("\0")) {
    const path = entry.slice(entry.indexOf("\t") + 1);
    if (entry.startsWith("120000 ")) throw new Error(`Symbolic link in repository: ${path}`);
    if (!path || /(^|\/)\./.test(path)) continue;
    if (accessFile.test(path)) policies.push(path);
    else files.add(path);
  }
  const templates = new Map<string, Template>();
  const schemaIds = new Set<string>();
  for await (const file of new Bun.Glob("templates/**/schema.json").scan(dir)) {
    const path = dirname(file).split(sep).join("/");
    if (!(await Bun.file(join(dir, path, "main.typ")).exists())) continue;
    const schema: RJSFSchema = await readJson(dir, `${path}/schema.json`);
    const id = schema["x-template-id"];
    if (typeof id !== "string" || !/^[A-Za-z0-9._~-]+$/.test(id) || id === "." || id === "..") {
      throw new Error(`Invalid or missing template ID in ${path}/schema.json`);
    }
    if (templates.has(id)) throw new Error(`Duplicate template ID ${id} in ${path}/schema.json`);
    // WHY: the shared validator caches schemas by $id and would check one template against the other
    const schemaId = schema.$id?.replace(/#\/?$/, "");
    if (schemaId && schemaIds.has(schemaId)) throw new Error(`Duplicate $id ${schemaId} in ${path}/schema.json`);
    if (schemaId) schemaIds.add(schemaId);
    try {
      rejectUnfilteredInternal(schema);
    } catch (error) {
      throw new Error(`Invalid ${path}/schema.json: ${errorMessage(error)}`, { cause: error });
    }
    templates.set(id, { id, path, title: schema.title ?? id, description: schema.description, schema });
  }
  const bindings = new Map<string, Binding>();
  const bindingFiles = [
    { path: "dms-bindings.json", id: undefined },
    ...[...templates.values()].map(({ path, id }) => ({ path: `${path}/dms-bindings.json`, id })),
  ];
  const lists = await Promise.all(
    bindingFiles
      .filter(({ path }) => files.has(path))
      .map(async ({ path, id }) => ({
        path,
        id,
        entries: bindingsSchema.safeParse(await readJson(dir, path)),
      })),
  );
  for (const { path, id, entries } of lists) {
    if (!entries.success) throw new Error(`Invalid ${path}: ${z.prettifyError(entries.error)}`);
    for (const binding of entries.data) {
      const templateId = id ?? binding.templateId;
      if (!templateId || (id && binding.templateId && binding.templateId !== id)) {
        throw new Error(`${path}: binding ${binding.bindingId} needs the template ID`);
      }
      if (bindings.has(binding.bindingId)) throw new Error(`Duplicate d.velop bindingId ${binding.bindingId}`);
      for (const { pattern } of binding.propertyFilters) RegExp(pattern);
      bindings.set(binding.bindingId, { ...binding, templateId });
    }
  }
  const access: AccessRules = new Map(
    await Promise.all(policies.map(async (path) => [path, await readRule(dir, path)] as const)),
  );
  return {
    source,
    dir,
    commitSha: (await $`git -C ${dir} rev-parse HEAD`.text()).trim(),
    typstVersion: (await $`typst --version`.text()).split(" ")[1]!,
    templates,
    bindings,
    files,
    access,
    loadedAt: new Date().toISOString(),
    validator: customizeValidator(),
  };
}

export function validatePayload(
  template: Template,
  payload: unknown,
  validator: TemplateRepo["validator"],
): { property?: string; message?: string }[] {
  const { errors } = validator.validateFormData(payload, template.schema);
  // WHY: a failing if/then also reports the concrete error inside "then", and RJSF names a missing field by its title, but callers send keys
  return errors
    .filter(({ name }) => name !== "if")
    .map(({ name, property, message, params }) => ({
      property,
      message: name === "required" ? `must have required property '${params.missingProperty}'` : message,
    }));
}

function withoutInternal(value: unknown, schema: RJSFSchema, root: RJSFSchema): unknown {
  const { $ref, ...siblings } = schema;
  const node = $ref ? { ...findSchemaDefinition($ref, root), ...siblings } : schema;
  if (node["x-internal"] === true) return undefined;
  if (Array.isArray(value)) {
    const items = node.items;
    return items && typeof items === "object" && !Array.isArray(items)
      ? value.map((item) => withoutInternal(item, items, root))
      : value;
  }
  if (!value || typeof value !== "object" || !node.properties) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) => {
      const property = node.properties?.[key];
      if (!property || typeof property !== "object") return [[key, child]];
      const visible = withoutInternal(child, property, root);
      return visible === undefined ? [] : [[key, visible]];
    }),
  );
}

async function compile(
  repo: TemplateRepo,
  template: Template,
  payload: unknown,
  format: string[],
  output: string,
): Promise<ArrayBuffer> {
  const encodedPayload = JSON.stringify(withoutInternal(payload, template.schema, template.schema));
  if (Buffer.byteLength(encodedPayload) > payloadMaxBytes) {
    throw new Error("Payload exceeds the 100 KiB limit");
  }
  const manifest = {
    templateRepoId: repo.source.id,
    templateId: template.id,
    commitSha: repo.commitSha,
    typstVersion: repo.typstVersion,
  };
  const typst = Bun.spawn(
    [
      "typst",
      "compile",
      "--root",
      repo.dir,
      "--package-path",
      join(repo.dir, "packages"),
      "--font-path",
      join(repo.dir, "fonts"),
      "--ignore-system-fonts",
      "--ignore-embedded-fonts",
      ...format,
      "--input",
      `template=/${template.path}`,
      "--input",
      `payload=${encodedPayload}`,
      "--input",
      `manifest=${JSON.stringify(manifest)}`,
      "-",
      output,
    ],
    { cwd: repo.dir, stdin: new TextEncoder().encode(envelope), stdout: "pipe", stderr: "pipe", timeout: 30_000 },
  );
  const [stdout, errors, exitCode] = await Promise.all([
    new Response(typst.stdout).arrayBuffer(),
    new Response(typst.stderr).text(),
    typst.exited,
  ]);
  if (exitCode !== 0) {
    // WHY: diagnostics reach MCP clients, so server paths and user ids must not appear; Typst prints them relative to cwd or absolute under --root
    const diagnostics = errors.replaceAll(repo.dir, "").replace(wrapperTrace, "");
    throw new Error(`typst compile failed for ${template.id}: ${diagnostics}`);
  }
  return stdout;
}

async function isolate(repo: TemplateRepo, template: Template, dir: string): Promise<TemplateRepo> {
  const root = join(dir, "root");
  const nested = new Set(
    [...repo.templates.values()].filter((item) => item.path !== template.path).map((item) => join(repo.dir, item.path)),
  );
  for (const policy of repo.access.keys()) {
    const path = dirname(policy);
    if (path.startsWith(template.path + "/")) nested.add(join(repo.dir, path));
  }
  await Promise.all(
    [template.path, "fonts", "packages"].map(async (path) => {
      const source = join(repo.dir, path);
      if (path !== template.path && !(await lstat(source).catch(() => undefined))) return;
      await cp(source, join(root, path), {
        recursive: true,
        filter: async (file) => {
          const name = basename(file);
          return (
            !name.startsWith(".") &&
            !accessFile.test(name) &&
            !nested.has(file) &&
            !(await lstat(file)).isSymbolicLink()
          );
        },
      });
    }),
  );
  return { ...repo, dir: root };
}

export async function render(
  repo: TemplateRepo,
  template: Template,
  payload: unknown,
  pdfStandard: "a-3b" | "ua-1" = "a-3b",
): Promise<ArrayBuffer> {
  const dir = await mkdtemp(join(tmpdir(), "neoreport-render-"));
  try {
    return await compile(await isolate(repo, template, dir), template, payload, ["--pdf-standard", pdfStandard], "-");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function pdfText(pdf: ArrayBuffer): Promise<string[]> {
  const pdftotext = Bun.spawn(["pdftotext", "-layout", "-", "-"], {
    stdin: new Uint8Array(pdf),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  const [text, errors, exitCode] = await Promise.all([
    new Response(pdftotext.stdout).text(),
    new Response(pdftotext.stderr).text(),
    pdftotext.exited,
  ]);
  if (exitCode !== 0) throw new Error(`pdftotext failed: ${errors}`);
  return text.split("\f").slice(0, -1);
}

export async function preview(
  repo: TemplateRepo,
  template: Template,
  payload: unknown,
  pdfStandard: boolean,
): Promise<{ text: string; png: string }[]> {
  const dir = await mkdtemp(join(tmpdir(), "neoreport-preview-"));
  try {
    const isolated = await isolate(repo, template, dir);
    const [texts] = await Promise.all([
      compile(isolated, template, payload, pdfStandard ? ["--pdf-standard", "a-3b"] : [], "-").then(pdfText),
      // WHY: Typst writes multi-page PNG only to files, one per page
      compile(isolated, template, payload, ["--format", "png", "--ppi", "96"], join(dir, "{0p}.png")),
    ]);
    const pages = (await readdir(dir)).filter((file) => file.endsWith(".png")).toSorted();
    return await Promise.all(
      pages.map(async (page, index) => ({
        text: texts[index] ?? "",
        png: Buffer.from(await Bun.file(join(dir, page)).arrayBuffer()).toString("base64"),
      })),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
