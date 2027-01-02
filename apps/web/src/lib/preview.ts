import { CompileFormatEnum } from "@myriaddreamin/typst.ts/compiler";
import type { Viewer } from "@embedpdf/viewer-react";
import { isRecord } from "@neoreport/shared/migrate";
import type { RJSFSchema, SchemaUtilsType } from "@rjsf/utils";
import { createTypstCompiler, FetchAccessModel, FetchPackageRegistry, initOptions } from "@myriaddreamin/typst.ts";
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import { api, appBase } from "@/lib/api";

class RepoAccessModel extends FetchAccessModel {
  override resolvePath(path: string) {
    return super.resolvePath(path.split("/").map(encodeURIComponent).join("/"));
  }
}

async function createTypst(templateRepoId: string, templateId: string) {
  const response = await api.api.v1.fonts[":templateRepoId"].$get({ param: { templateRepoId } });
  if (!response.ok) throw new Error("Fonts could not be loaded");
  const fonts = await response.json();
  const files = new RepoAccessModel(
    `${appBase}api/v1/repo/${encodeURIComponent(templateRepoId)}/${encodeURIComponent(templateId)}`,
    {
      fullyCached: true,
    },
  );
  const preview = new FetchPackageRegistry(files);
  const compiler = createTypstCompiler();
  await compiler.init({
    getModule: () => compilerWasm,
    beforeBuild: [
      initOptions.loadFonts(
        fonts.map((path) => files.resolvePath(`/${path}`)),
        { assets: false },
      ),
      initOptions.withAccessModel(files),
      initOptions.withPackageRegistry({
        // INVARIANT: like the server's --package-path <repo>/packages, only missing preview packages come from the internet
        resolve: (spec, context) => {
          const dir = `/packages/${spec.namespace}/${spec.name}/${spec.version}`;
          return spec.namespace === "preview" && !files.readAll(`${dir}/typst.toml`)
            ? preview.resolve(spec, context)
            : dir;
        },
      }),
    ],
  });
  return compiler;
}

let typst: { id: string; instance: ReturnType<typeof createTypst> } | undefined;

export function dropCompiler() {
  typst = undefined;
}

export async function renderPreview(
  templateRepoId: string,
  templateId: string,
  templatePath: string,
  payload: unknown,
) {
  const id = templateRepoId + "/" + templateId;
  if (typst?.id !== id) typst = { id, instance: createTypst(templateRepoId, templateId) };
  const current = typst;
  try {
    const compiler = await current.instance;
    const { result, diagnostics } = await compiler.compile({
      mainFilePath: `/${templatePath}/main.typ`,
      inputs: { payload: JSON.stringify(payload) },
      diagnostics: "unix",
      format: CompileFormatEnum.pdf,
    });
    if (!result) throw new Error(diagnostics?.join("\n") ?? "Typst compile failed");
    return result;
  } catch (error) {
    // WHY: a failed build and typst.ts itself remember failed downloads, so the next attempt needs a new compiler
    if (typst === current) typst = undefined;
    throw error;
  }
}

type PreviewField = { path: string; label: string };
export type PreviewMark = PreviewField & {
  pageIndex: number;
  bounds: { x: number; y: number; width: number; height: number };
};

export async function previewMarks(
  target: ReturnType<Viewer["forDocument"]>,
  payload: unknown,
  schemaUtils: SchemaUtilsType,
  signal: AbortSignal,
): Promise<PreviewMark[]> {
  const values = new Map<string, { fields: PreviewField[]; list?: string }>();
  function collect(value: unknown, schema: RJSFSchema, path: string, list?: string) {
    const node = schemaUtils.retrieveSchema(schema, value);
    if (Array.isArray(value) || isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        const child = Array.isArray(value) ? node.items : node.properties?.[key];
        if (isRecord(child))
          collect(item, child, path ? path + "." + key : key, Array.isArray(value) ? path : undefined);
      }
    } else if (typeof value === "string" && value.trim()) {
      const text = node.format === "date" ? value.split("-").toReversed().join(".") : value.toLowerCase();
      const entry = values.get(text) ?? { fields: [], list };
      if (entry.list !== list) entry.list = undefined;
      entry.fields.push({ path, label: node.title ?? path });
      values.set(text, entry);
    }
  }
  collect(payload, schemaUtils.getRootSchema(), "");

  const search = target.get("search");
  const marks: PreviewMark[] = [];
  await Promise.all(
    Array.from(values, async ([text, { fields, list }]) => {
      if (fields.length > 1 && !list) return;
      const hits = await search.findAll({ text, wholeWord: true }, { snippets: false, signal });
      // WHY: repeated values can only be assigned by row within one unambiguous list.
      if (fields.length > 1 && fields.length !== hits.length) return;
      hits.forEach(({ pageIndex, bounds }, index) => {
        if (bounds) marks.push({ ...(fields[index] ?? fields[0]!), pageIndex, bounds });
      });
    }),
  );
  return marks.toSorted((a, b) => a.pageIndex - b.pageIndex || a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
}
