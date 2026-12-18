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
