import { requireMcpAuth } from "@better-auth/mcp";
import { z } from "@hono/zod-openapi";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Environment } from "@neoreport/shared/env";
import { DPOP_SIGNING_ALGORITHMS, parseAccessTokenAuthorization } from "better-auth/oauth2";
import { auth, hasMcpConsent, mcpConsentClaim, mcpResource } from "./auth";
import { recordAudit } from "./audit-request";
import { membership } from "./rbac";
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

const actorSchema = z.object({ userId: z.string().min(1), name: z.string(), email: z.string() });

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

async function repoFor(userId: string, branchName: string | undefined): Promise<TemplateRepo> {
  return branchName ? scanTemplateRepo(await projectBranchDir(userId, branchName)) : templateRepo();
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

export function mcpHandler(env: Environment, audit?: typeof recordAudit) {
  return createMcpHandler(({ authInfo }) => {
    const actor = () => actorSchema.parse(authInfo?.extra);
    const server = new McpServer({ name: "neoreport", version: "1.0.0" });

    server.registerTool(
      "list_templates",
      {
        description: "List the templates with the repository commit and the Typst version that renders them.",
        inputSchema: z.object({ branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(actor().userId, args.branch);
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
        const repo = await repoFor(actor().userId, args.branch);
        const { id, schema } = templateOf(repo, args.templateId);
        const exampleText = await readText(repo, `templates/${id}/example.json`).catch(() => undefined);
        return json({
          schema,
          main: await readText(repo, `templates/${id}/main.typ`),
          example: exampleText ? JSON.parse(exampleText) : null,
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
        content: [{ type: "text", text: await readText(await repoFor(actor().userId, args.branch), args.path) }],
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
        const repo = await repoFor(actor().userId, args.branch);
        const errors = validatePayload(templateOf(repo, args.templateId), args.payload, repo.validator);
        return json({ valid: errors.length === 0, errors });
      },
    );

    server.registerTool(
      "preview_template",
      {
        description:
          "Compile a template with the Typst CLI and return one PNG image per page. Uses example.json without payload; pdfStandardCheck also renders the PDF/A-3b.",
        inputSchema: z.object({
          templateId,
          payload: payload.optional(),
          branch,
          pdfStandardCheck: z.boolean().optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(actor().userId, args.branch);
        const template = templateOf(repo, args.templateId);
        const data = args.payload ?? JSON.parse(await readText(repo, `templates/${template.id}/example.json`));
        const errors = validatePayload(template, data, repo.validator);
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
            ...pages.map((png) => ({
              type: "image" as const,
              data: png,
              mimeType: "image/png",
            })),
          ],
        };
      },
    );

    server.registerTool(
      "create_project_branch",
      {
        description: `Create or resume an isolated working copy of a project branch from ${env.GIT_BRANCH}. Names start with mcp/.`,
        inputSchema: z.object({ branch: z.string().describe("Branch name, e.g. mcp/kunde-a") }),
      },
      async (args) => {
        const result = await createProjectBranch(env, actor().userId, args.branch);
        await audit?.({
          actorId: actor().userId,
          channel: "mcp",
          action: "mcp.branch",
          outcome: "succeeded",
          objectId: result.baseCommitSha,
        });
        return json(result);
      },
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
        await writeProjectFile(actor().userId, args.branch, args.path, args.content);
        await audit?.({ actorId: actor().userId, channel: "mcp", action: "mcp.branch", outcome: "succeeded" });
        return json({ branch: args.branch, path: args.path });
      },
    );

    server.registerTool(
      "diff_project_branch",
      {
        description: `Show git status and the diff of a project branch against its base commit.`,
        inputSchema: z.object({ branch: z.string() }),
        annotations: { readOnlyHint: true },
      },
      async (args) => json(await diffProjectBranch(actor().userId, args.branch)),
    );

    server.registerTool(
      "commit_project_branch",
      {
        description: "Commit all changes of a project branch as the signed-in user and optionally push that branch.",
        inputSchema: z.object({ branch: z.string(), message: z.string().min(1), push: z.boolean().optional() }),
      },
      async (args) => {
        const { userId, name, email } = actor();
        const result = await commitProjectBranch(
          env,
          userId,
          args.branch,
          args.message,
          { name, email },
          args.push ?? false,
        );
        await audit?.({
          actorId: userId,
          channel: "mcp",
          action: "mcp.branch",
          outcome: "succeeded",
          objectId: result.commitSha,
        });
        return json(result);
      },
    );

    return server;
  });
}

export function mcpRoute(env: Environment) {
  const handler = mcpHandler(env, recordAudit);
  const resource = new URL(mcpResource);
  const metadata = `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname}`;
  return requireMcpAuth(
    auth,
    async (request, claims) => {
      const { sub, azp, [mcpConsentClaim]: consentId } = claims;
      const authorization = parseAccessTokenAuthorization(request.headers.get("Authorization"));
      if (
        !sub ||
        typeof azp !== "string" ||
        (consentId !== undefined && typeof consentId !== "string") ||
        !(await hasMcpConsent(sub, azp, consentId))
      ) {
        const challenge =
          authorization?.scheme === "DPoP"
            ? `DPoP error="invalid_token", algs="${DPOP_SIGNING_ALGORITHMS.join(" ")}"`
            : `Bearer error="invalid_token", resource_metadata="${metadata}"`;
        return Response.json(
          { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Unauthorized" } },
          {
            status: 401,
            headers: { "WWW-Authenticate": challenge, "Access-Control-Expose-Headers": "WWW-Authenticate" },
          },
        );
      }
      const { internalAdapter } = await auth.$context;
      const [user, access] = await Promise.all([internalAdapter.findUserById(sub), membership(sub)]);
      if (!user || !access) return Response.json({ error: "Forbidden" }, { status: 403 });
      return handler.fetch(request, {
        authInfo: {
          token: authorization?.token ?? "",
          clientId: azp,
          scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
          extra: { userId: user.id, name: user.name, email: user.email },
        },
      });
    },
    { resource: mcpResource },
  );
}
