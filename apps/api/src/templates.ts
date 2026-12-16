import { chmod, copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { Environment } from "@neoreport/shared/env";
import { findSchemaDefinition, type RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import { $ } from "bun";

export type Template = { id: string; path: string; title: string; description?: string; schema: RJSFSchema };
export type TemplateRepo = {
  dir: string;
  commitSha: string;
  typstVersion: string;
  loadedAt: string;
  templates: Map<string, Template>;
  files: Set<string>;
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

let loaded: TemplateRepo | undefined;
let queue: Promise<unknown> = Promise.resolve();

export function templateRepo(): TemplateRepo {
  if (!loaded) throw new Error("Template repository is not loaded");
  return loaded;
}

export function loadTemplateRepo(env: Environment, baseDir: string): Promise<TemplateRepo> {
  // WHY: syncs run one after another, so an older clone never replaces a newer one
  const next = queue.then(() => cloneTemplateRepo(env, baseDir));
  queue = next.catch(() => undefined);
  return next;
}

async function cloneTemplateRepo(env: Environment, baseDir: string): Promise<TemplateRepo> {
  const dir = join(baseDir, crypto.randomUUID());
  await $`git clone --quiet --depth 1 --branch ${env.GIT_BRANCH} ${env.GIT_REPO_URL} ${dir}`.env(
    await gitEnv(env, baseDir),
  );
  // WHY: Typst can read /.git/config under --root, so drop the remote URL with any embedded token
  await $`git -C ${dir} remote remove origin`.quiet();

  const previous = loaded;
  loaded = await scanTemplateRepo(dir);
  // WHY: renders still running on the previous clone end within their 30 s timeout
  if (previous) setTimeout(() => void rm(previous.dir, { recursive: true, force: true }), 60_000).unref();
  return loaded;
}

export async function gitEnv(env: Environment, baseDir: string): Promise<Record<string, string | undefined>> {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    ...(env.GIT_SSH_KEY_FILE && {
      GIT_SSH_COMMAND: await sshCommand(env.GIT_SSH_KEY_FILE, env.GIT_SSH_KNOWN_HOSTS_FILE, baseDir),
    }),
  };
}

export async function scanTemplateRepo(dir: string): Promise<TemplateRepo> {
  const templates = new Map<string, Template>();
  for await (const file of new Bun.Glob("templates/**/schema.json").scan(dir)) {
    const segments = file.split(sep).join("/").split("/");
    const path = segments.slice(0, -1).join("/");
    if (!(await Bun.file(join(dir, path, "main.typ")).exists())) continue;
    const schema: RJSFSchema = await Bun.file(join(dir, file)).json();
    const id = Object.hasOwn(schema, "x-template-id") ? schema["x-template-id"] : segments.length === 3 && segments[1];
    if (typeof id !== "string" || !/^[A-Za-z0-9._~-]+$/.test(id) || id === "." || id === "..") {
      throw new Error(`Invalid or missing template ID in ${path}/schema.json`);
    }
    if (templates.has(id)) throw new Error(`Duplicate template ID ${id} in ${path}/schema.json`);
    templates.set(id, { id, path, title: schema.title ?? id, description: schema.description, schema });
  }
  return {
    dir,
    commitSha: (await $`git -C ${dir} rev-parse HEAD`.text()).trim(),
    typstVersion: (await $`typst --version`.text()).split(" ")[1]!,
    templates,
    files: new Set(
      (await $`git -C ${dir} ls-files -z`.text()).split("\0").filter((path) => path && !/(^|\/)\./.test(path)),
    ),
    loadedAt: new Date().toISOString(),
    validator: customizeValidator(),
  };
}

async function sshCommand(keyFile: string, knownHostsFile: string | undefined, baseDir: string): Promise<string> {
  // WHY: ssh rejects keys readable by others, and mounted secrets often are
  const key = join(baseDir, "deploy-key");
  await mkdir(baseDir, { recursive: true });
  await copyFile(keyFile, key);
  await chmod(key, 0o600);
  const knownHosts = knownHostsFile ? ` -o UserKnownHostsFile='${knownHostsFile}'` : "";
  return `ssh -i '${key}' -o IdentitiesOnly=yes -o BatchMode=yes${knownHosts}`;
}

export function validatePayload(
  template: Template,
  payload: unknown,
  validator: TemplateRepo["validator"],
): { property?: string; message?: string }[] {
  return validator
    .validateFormData(payload, template.schema)
    .errors.map(({ property, message }) => ({ property, message }));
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
  const manifest = { templateId: template.id, commitSha: repo.commitSha, typstVersion: repo.typstVersion };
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
  // WHY: diagnostics reach MCP clients, so server paths and user ids must not appear; Typst prints them relative to cwd or absolute under --root
  if (exitCode !== 0) throw new Error(`typst compile failed for ${template.id}: ${errors.replaceAll(repo.dir, "")}`);
  return stdout;
}

export function render(repo: TemplateRepo, template: Template, payload: unknown): Promise<ArrayBuffer> {
  return compile(repo, template, payload, ["--pdf-standard", "a-3b"], "-");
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
    const [texts] = await Promise.all([
      compile(repo, template, payload, pdfStandard ? ["--pdf-standard", "a-3b"] : [], "-").then(pdfText),
      // WHY: Typst writes multi-page PNG only to files, one per page
      compile(repo, template, payload, ["--format", "png", "--ppi", "96"], join(dir, "{0p}.png")),
    ]);
    const pages = (await readdir(dir)).toSorted();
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
