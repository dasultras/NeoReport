import { isRecord } from "@neoreport/shared/migrate";
import type { RJSFSchema, SchemaUtilsType } from "@rjsf/utils";
import {
  createTypstCompiler,
  createTypstRenderer,
  FetchAccessModel,
  FetchPackageRegistry,
  initOptions,
} from "@myriaddreamin/typst.ts";
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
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
  const renderer = createTypstRenderer();
  await Promise.all([
    compiler.init({
      getModule: () => compilerWasm,
      beforeBuild: [
        initOptions.loadFonts(
          fonts.map((path) => files.resolvePath(`/${path}`)),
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

let typst: { id: string; instance: ReturnType<typeof createTypst> } | undefined;

export async function renderPreview(
  templateRepoId: string,
  templateId: string,
  templatePath: string,
  payload: unknown,
): Promise<string> {
  const id = templateRepoId + "/" + templateId;
  if (typst?.id !== id) typst = { id, instance: createTypst(templateRepoId, templateId) };
  const { compiler, renderer } = await typst.instance;
  const { result, diagnostics } = await compiler.compile({
    mainFilePath: `/${templatePath}/main.typ`,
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

type PreviewField = { path: string; label: string };
export type PreviewMark = PreviewField & { style: { left: string; top: string; width: string; height: string } };

export function previewMarks(svg: string, payload: unknown, schemaUtils: SchemaUtilsType): PreviewMark[] {
  const values = new Map<string, { fields: PreviewField[]; positions: PreviewMark["style"][]; list?: string }>();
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
      const entry = values.get(text) ?? { fields: [], positions: [], list };
      if (entry.list !== list) entry.list = undefined;
      entry.fields.push({ path, label: node.title ?? path });
      values.set(text, entry);
    }
  }
  collect(payload, schemaUtils.getRootSchema(), "");

  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const box = doc.querySelector("svg")?.viewBox.baseVal;
  if (!box?.width || !box.height) return [];
  for (const run of doc.querySelectorAll<SVGForeignObjectElement>(".typst-text foreignObject")) {
    const text = run.textContent?.toLowerCase() ?? "";
    const width = run.width.baseVal.value;
    const height = run.height.baseVal.value;
    if (!text || !width || !height) continue;
    // WHY: getCTM returns identity in a detached SVG. Keep template markup out of the live document.
    const matrix = new DOMMatrix();
    for (let group = run.parentElement; group instanceof SVGGraphicsElement; group = group.parentElement) {
      const transform = group.transform.baseVal.consolidate();
      if (transform) matrix.preMultiplySelf(transform.matrix);
    }
    if (matrix.b || matrix.c || matrix.a <= 0 || matrix.d <= 0) continue;
    const glyphs = run.closest(".typst-text")?.querySelectorAll("use");
    const scale = run.parentElement instanceof SVGGraphicsElement && run.parentElement.transform.baseVal[0]?.matrix.a;
    const offset = (index: number) => {
      const glyph = glyphs?.length === text.length && glyphs[index];
      return glyph && scale ? glyph.x.baseVal.value / scale : (width * index) / text.length;
    };
    for (const [value, { positions }] of values) {
      const start = text.indexOf(value);
      if (start < 0 || text.lastIndexOf(value) !== start) continue;
      const end = start + value.length;
      if (/[\p{L}\p{N}]/u.test((text[start - 1] ?? "") + (text[end] ?? ""))) continue;
      const x = offset(start);
      positions.push({
        left: ((matrix.e + x * matrix.a) / box.width) * 100 + "%",
        top: ((matrix.f + run.y.baseVal.value * matrix.d) / box.height) * 100 + "%",
        width: (((offset(end) - x) * matrix.a) / box.width) * 100 + "%",
        height: ((height * matrix.d) / box.height) * 100 + "%",
      });
    }
  }
  const marks: PreviewMark[] = [];
  for (const { fields, positions, list } of values.values()) {
    // WHY: identical text can be assigned by row only within one list with one occurrence per entry.
    if (fields.length > 1 && (!list || fields.length !== positions.length)) continue;
    positions.forEach((style, index) => marks.push({ ...(fields[index] ?? fields[0]!), style }));
  }
  return marks.toSorted(
    (a, b) => parseFloat(a.style.top) - parseFloat(b.style.top) || parseFloat(a.style.left) - parseFloat(b.style.left),
  );
}
