import {
  createTypstCompiler,
  createTypstRenderer,
  FetchAccessModel,
  FetchPackageRegistry,
  initOptions,
} from "@myriaddreamin/typst.ts";
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import { findSchemaDefinition, type RJSFSchema } from "@rjsf/utils";
import { api } from "@/lib/api";

const repoRoot = "/api/v1/repo";

async function createTypst() {
  const response = await api.api.v1.fonts.$get();
  if (!response.ok) throw new Error("Fonts could not be loaded");
  const fonts = await response.json();
  const files = new FetchAccessModel(repoRoot, { fullyCached: true });
  const preview = new FetchPackageRegistry(files);
  const compiler = createTypstCompiler();
  const renderer = createTypstRenderer();
  await Promise.all([
    compiler.init({
      getModule: () => compilerWasm,
      beforeBuild: [
        initOptions.loadFonts(
          fonts.map((path) => `${repoRoot}/${path}`),
          { assets: false },
        ),
        initOptions.withAccessModel(files),
        initOptions.withPackageRegistry({
          // INVARIANT: matches the server's --package-path <repo>/packages for non-preview namespaces
          resolve: (spec, context) =>
            spec.namespace === "preview"
              ? preview.resolve(spec, context)
              : `/packages/${spec.namespace}/${spec.name}/${spec.version}`,
        }),
      ],
    }),
    renderer.init({ getModule: () => rendererWasm }),
  ]);
  return { compiler, renderer };
}

let typst: ReturnType<typeof createTypst> | undefined;

export async function renderPreview(templateId: string, payload: unknown): Promise<string> {
  typst ??= createTypst();
  const { compiler, renderer } = await typst;
  const { result, diagnostics } = await compiler.compile({
    mainFilePath: `/templates/${templateId}/main.typ`,
    inputs: { payload: JSON.stringify(payload) },
    diagnostics: "unix",
  });
  if (!result) throw new Error(diagnostics?.join("\n") ?? "Typst compile failed");
  const svg = await renderer.runWithSession(async (session) => {
    renderer.manipulateData({ renderSession: session, action: "reset", data: result });
    return renderer.renderSvg({ renderSession: session });
  });
  // WORKAROUND: typst.ts inlines an unescaped <script> meant for HTML embedding, which breaks the SVG as an image
  return svg.replace(/<script[\s\S]*?<\/script>/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// WHY: templates read required fields unguarded, so the preview borrows them from example.json until they are filled
export function withRequiredExamples(schema: RJSFSchema, root: RJSFSchema, value: unknown, example: unknown): unknown {
  const node = schema.$ref ? findSchemaDefinition(schema.$ref, root) : schema;
  if (node.type === "array") {
    const examples = Array.isArray(example) ? example : [];
    const items = Array.isArray(value) && value.length > 0 ? value : (node.minItems ?? 0) > 0 ? examples : value;
    const itemSchema = node.items;
    if (!Array.isArray(items) || !isRecord(itemSchema)) return items;
    return items.map((item, index) => {
      const itemExample = examples[index] ?? examples[0];
      return withRequiredExamples(itemSchema, root, item ?? itemExample, itemExample);
    });
  }
  if (node.type !== "object" || (value !== undefined && !isRecord(value))) return value;
  const examples = isRecord(example) ? example : {};
  const result: Record<string, unknown> = { ...value };
  for (const key of node.required ?? []) result[key] ??= examples[key];
  for (const [key, property] of Object.entries(node.properties ?? {})) {
    if (result[key] !== undefined && isRecord(property)) {
      result[key] = withRequiredExamples(property, root, result[key], examples[key]);
    }
  }
  return result;
}
