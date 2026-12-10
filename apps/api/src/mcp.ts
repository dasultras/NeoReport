import { join } from "node:path";
import { requireMcpAuth } from "@better-auth/mcp";
import { z } from "@hono/zod-openapi";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Environment } from "@neoreport/shared/env";
import { auth, mcpResource } from "./auth";
import {
  commitProjectBranch,
  createProjectBranch,
  diffProjectBranch,
  projectBranchDir,
  repoPath,
  writeProjectFile,
} from "./mcp-branch";
import { preview, render, scanTemplateRepo, type TemplateRepo, templateRepo, validatePayload } from "./templates";

const branch = z.string().optional().describe("Project branch such as mcp/kunde-a; omit for the published templates");
const templateId = z.string().describe("Template id from list_templates");
const payload = z.record(z.string(), z.unknown()).describe("Form data matching the template's schema.json");

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

async function repoFor(branchName: string | undefined): Promise<TemplateRepo> {
  return branchName ? scanTemplateRepo(await projectBranchDir(branchName)) : templateRepo();
}

function templateOf(repo: TemplateRepo, id: string) {
  const template = repo.templates.get(id);
  if (!template) throw new Error(`Unknown template ${id}`);
  return template;
}

async function readText(repo: TemplateRepo, path: string): Promise<string> {
  const file = Bun.file(await repoPath(repo.dir, path));
  if (!(await file.exists())) throw new Error(`Not found: ${path}`);
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`Not a text file: ${path}`);
  return text;
}

export function mcpHandler(env: Environment) {
  return createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: "neoreport", version: "1.0.0" });

    server.registerTool(
      "list_templates",
      {
        description: "List the templates with the repository commit and the Typst version that renders them.",
        inputSchema: z.object({ branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.branch);
        return json({
          commitSha: repo.commitSha,
          typstVersion: repo.typstVersion,
          templates: [...repo.templates.values()]
            .map(({ id, title, description }) => ({ id, title, description }))
            .toSorted((a, b) => a.title.localeCompare(b.title, "de")),
        });
      },
    );

    server.registerTool(
      "get_template",
      {
        description: "Read a template's schema.json, main.typ and example.json.",
        inputSchema: z.object({ templateId, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.branch);
        const { id, schema } = templateOf(repo, args.templateId);
        const example = Bun.file(join(repo.dir, "templates", id, "example.json"));
        return json({
          schema,
          main: await readText(repo, `templates/${id}/main.typ`),
          example: (await example.exists()) ? await example.json() : null,
        });
      },
    );

    server.registerTool(
      "read_repo_file",
      {
        description: "Read a text file of the template repository, e.g. packages/corp/design/0.1.0/lib.typ.",
        inputSchema: z.object({ path: z.string().describe("Path relative to the repository root"), branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => ({
        content: [{ type: "text", text: await readText(await repoFor(args.branch), args.path) }],
      }),
    );

    server.registerTool(
      "validate_payload",
      {
        description: "Validate form data against a template's schema.json.",
        inputSchema: z.object({ templateId, payload, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const errors = validatePayload(templateOf(await repoFor(args.branch), args.templateId), args.payload);
        return json({ valid: errors.length === 0, errors });
      },
    );

    server.registerTool(
      "preview_template",
      {
        description:
          "Compile a template with the Typst CLI and return one SVG per page. Uses example.json without payload; pdfStandardCheck also renders the PDF/A-3b.",
        inputSchema: z.object({
          templateId,
          payload: payload.optional(),
          branch,
          pdfStandardCheck: z.boolean().optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.branch);
        const template = templateOf(repo, args.templateId);
        const data = args.payload ?? JSON.parse(await readText(repo, `templates/${template.id}/example.json`));
        const errors = validatePayload(template, data);
        if (errors.length > 0) return { ...json({ valid: false, errors }), isError: true };
        const pages = await preview(repo, template, data);
        const summary = [`${pages.length} page(s)`];
        if (args.pdfStandardCheck) {
          await render(repo, template, data);
          summary.push("PDF/A-3b: ok");
        }
        return {
          content: [
            { type: "text", text: summary.join("\n") },
            ...pages.map((svg, index) => ({
              type: "resource" as const,
              resource: {
                uri: `neoreport://preview/${template.id}/${index + 1}.svg`,
                mimeType: "image/svg+xml",
                text: svg,
              },
            })),
          ],
        };
      },
    );

    server.registerTool(
      "create_project_branch",
      {
        description: `Create an isolated working copy of a new branch from ${env.GIT_BRANCH}. Names start with mcp/.`,
        inputSchema: z.object({ branch: z.string().describe("New branch name, e.g. mcp/kunde-a") }),
      },
      async (args) => json(await createProjectBranch(env, args.branch)),
    );

    server.registerTool(
      "write_template_file",
      {
        description: "Write a UTF-8 text file into a project branch, e.g. templates/angebot/main.typ.",
        inputSchema: z.object({
          branch: z.string(),
          path: z.string().describe("Path relative to the repository root"),
          content: z.string(),
        }),
      },
      async (args) => {
        await writeProjectFile(args.branch, args.path, args.content);
        return json({ branch: args.branch, path: args.path });
      },
    );

    server.registerTool(
      "diff_project_branch",
      {
        description: `Show git status and the diff of a project branch against ${env.GIT_BRANCH}.`,
        inputSchema: z.object({ branch: z.string() }),
        annotations: { readOnlyHint: true },
      },
      async (args) => json(await diffProjectBranch(env, args.branch)),
    );

    server.registerTool(
      "commit_project_branch",
      {
        description: "Commit all changes of a project branch as the signed-in user and optionally push that branch.",
        inputSchema: z.object({ branch: z.string(), message: z.string().min(1), push: z.boolean().optional() }),
      },
      async (args) => {
        const author = z.object({ name: z.string(), email: z.string() }).parse(authInfo?.extra);
        return json(await commitProjectBranch(env, args.branch, args.message, author, args.push ?? false));
      },
    );

    return server;
  });
}

export function mcpRoute(env: Environment) {
  const handler = mcpHandler(env);
  return requireMcpAuth(
    auth,
    async (request, claims) => {
      const user = claims.sub ? await (await auth.$context).internalAdapter.findUserById(claims.sub) : null;
      if (!user) return Response.json({ error: "Unknown user" }, { status: 403 });
      return handler.fetch(request, {
        authInfo: {
          token: request.headers.get("Authorization")?.split(" ")[1] ?? "",
          clientId: String(claims.azp),
          scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
          extra: { name: user.name, email: user.email },
        },
      });
    },
    { resource: mcpResource },
  );
}
