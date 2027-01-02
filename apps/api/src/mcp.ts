import { posix } from "node:path";
import { auditAccess } from "./audit";
import { isRecord } from "@neoreport/shared/migrate";
import { errorMessage } from "./errors";
import { AccessGroups, activeGroups, hasGrant, permitted } from "./template-access";
import { database } from "./db";
import { requireMcpAuth } from "@better-auth/mcp";
import { z } from "@hono/zod-openapi";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { DPOP_SIGNING_ALGORITHMS, parseAccessTokenAuthorization } from "better-auth/oauth2";
import { auth, hasMcpConsent, mcpConsentClaim, mcpEditScope, mcpResource } from "./auth";
import { recordAudit } from "./audit-request";
import { membership } from "./membership";
import {
  commitProjectBranch,
  createProjectBranch,
  deleteProjectFile,
  diffProjectBranch,
  editProjectFile,
  listRepoFiles,
  projectBranchDir,
  repoPath,
  writeProjectFile,
} from "./mcp-branch";
import { submitProjectBranch } from "./template-reviews";
import {
  preview,
  render,
  reviewSha,
  scanTemplateRepo,
  type TemplateRepo,
  templateRepos,
  validatePayload,
} from "./templates";

const projectBranch = z
  .string()
  .describe("Project branch from create_project_branch, named mcp/<name> such as mcp/kunde-a");
const branch = projectBranch
  .optional()
  .describe(
    "Project branch from create_project_branch, named mcp/<name> such as mcp/kunde-a; omit for the published templates",
  );
const templateRepoId = z.string().describe("Repository ID from list_repositories");
const templateId = z.string().describe("Template id from list_templates");
const payload = z.record(z.string(), z.unknown()).describe("Form data matching the template's schema.json");
const filePath = z
  .string()
  .describe("Path relative to the repository root, e.g. templates/50/Hilfe zur Pflege/Bußgeldbescheid/main.typ");
const listLimit = 200;

const instructions = `NeoReport renders documents from Typst templates kept in Git repositories. Start with list_repositories and pass templateRepoId to each tool:
- list_templates returns each template's stable id and directory path under templates/.
- Each template directory contains main.typ (Typst source that reads sys.inputs.payload), schema.json (JSON Schema of the form data with a unique, stable x-template-id), and optionally example.json (sample form data for previews).
- packages/<namespace>/<name>/<version>/: shared Typst packages, imported as @<namespace>/<name>:<version>
Without branch, tools read the published templates. Changes go through a project branch:
create_project_branch → list_repo_files / get_template / read_repo_file → write_template_file / edit_template_file → preview_template → diff_project_branch → commit_project_branch → submit_project_branch. Submit only when ready for a second person to review and publish in NeoReport.`;

const actorSchema = z.object({
  groups: z.instanceof(AccessGroups),
  userId: z.string().min(1),
  name: z.string(),
  email: z.string(),
});

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isRecord(patch)) return patch;
  const merged = new Map(Object.entries(isRecord(target) ? target : {}));
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) merged.delete(key);
    else merged.set(key, mergePatch(merged.get(key), value));
  }
  return Object.fromEntries(merged);
}

function published(id: string): TemplateRepo {
  const repo = templateRepos.get(id);
  if (!repo) throw new Error("Unknown template repository");
  return repo;
}

async function readText(repo: TemplateRepo, path: string): Promise<string> {
  const file = Bun.file(await repoPath(repo.dir, path));
  if (!(await file.exists())) throw new Error(`Not found: ${path}`);
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`Not a text file: ${path}`);
  return text;
}

export function mcpHandler(audit?: typeof recordAudit) {
  return createMcpHandler(({ authInfo }) => {
    const actor = actorSchema.parse(authInfo?.extra);
    const { groups } = actor;
    const editable = (repo: TemplateRepo) => hasGrant(repo, groups, "edit");
    function project(id: string, path?: string) {
      const repo = published(id);
      if (!editable(repo)) throw new Error("Forbidden");
      if (path?.split("/").includes("..")) throw new Error(`Invalid path ${path}`);
      if (path && !permitted(repo, posix.dirname(path) === "." ? "" : posix.dirname(path), groups, "edit"))
        throw new Error("Forbidden");
      return repo;
    }
    async function repoFor(id: string, branchName?: string) {
      const repo = project(id);
      const draft = branchName
        ? await scanTemplateRepo(await projectBranchDir(repo, actor.userId, branchName), repo.source)
        : repo;
      return draft;
    }
    function editableTemplate(repo: TemplateRepo, id: string, scope: "catalog" | "direct" = "direct") {
      const template = repo.templates.get(id);
      const active = published(repo.source.id);
      const original = active.templates.get(id);
      if (
        !template ||
        !permitted(active, template.path, groups, "edit", scope) ||
        (original && original.path !== template.path && !permitted(active, original.path, groups, "edit", scope))
      )
        return;
      return template;
    }
    function templateOf(repo: TemplateRepo, id: string) {
      const template = editableTemplate(repo, id);
      if (!template) throw new Error(`Unknown template ${id}`);
      return template;
    }

    const server = new McpServer({ name: "neoreport", version: "1.0.0" }, { instructions });

    server.registerTool(
      "list_repositories",
      {
        title: "List template repositories",
        description: "List available template repository IDs and display names.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async () => json([...templateRepos.values()].filter(editable).map(({ source: { id, name } }) => ({ id, name }))),
    );
    server.registerTool(
      "list_templates",
      {
        title: "List templates",
        description:
          "List the templates with stable id, repository-relative directory path, title and description, plus the repository commit and Typst version. Use the id for get_template, validate_payload or preview_template. Returns JSON { commitSha, typstVersion, templates }. For file paths outside the template catalog use list_repo_files.",
        inputSchema: z.object({ templateRepoId, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.templateRepoId, args.branch);
        return json({
          commitSha: repo.commitSha,
          typstVersion: repo.typstVersion,
          templates: [...repo.templates.values()]
            .filter((item) => editableTemplate(repo, item.id, "catalog"))
            .map(({ id, path, title, description }) => ({ id, path, title, description }))
            .toSorted((a, b) => a.title.localeCompare(b.title, "de")),
        });
      },
    );

    server.registerTool(
      "get_template",
      {
        title: "Get template files",
        description:
          "Read the three files of one template: schema.json, main.typ and example.json. Returns one plain text block per file, not JSON: the first line is the repository path, the rest the original file content; a missing example.json reads '(file does not exist)'. For any other single file, such as a package, use read_repo_file; list_repo_files lists paths and list_templates the template ids.",
        inputSchema: z.object({ templateRepoId, templateId, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.templateRepoId, args.branch);
        const { path } = templateOf(repo, args.templateId);
        const block = (name: string, text: string) => ({
          type: "text" as const,
          text: `${path}/${name}\n${text}`,
        });
        const example = await readText(repo, `${path}/example.json`).catch(() => "(file does not exist)");
        return {
          content: [
            block("schema.json", await readText(repo, `${path}/schema.json`)),
            block("main.typ", await readText(repo, `${path}/main.typ`)),
            block("example.json", example),
          ],
        };
      },
    );

    server.registerTool(
      "list_repo_files",
      {
        title: "List repository files",
        description: `List the file paths of the template repository, sorted and relative to its root, e.g. to find paths for read_repo_file or delete_template_file. On a project branch the list reflects its uncommitted state: new files included, deleted ones left out. Returns JSON { files, total, note? } with at most ${listLimit} paths; note explains a truncated or empty listing. For template ids and titles use list_templates, for a template's own files get_template.`,
        inputSchema: z.object({
          templateRepoId,
          branch,
          path: z
            .string()
            .optional()
            .describe("Directory to list, e.g. templates/50/Hilfe zur Pflege; omit for the whole repository"),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const dir = args.branch
          ? await projectBranchDir(project(args.templateRepoId), actor.userId, args.branch)
          : project(args.templateRepoId).dir;
        const files = (await listRepoFiles(dir, args.path)).filter((path) =>
          permitted(
            project(args.templateRepoId),
            path.includes("/") ? posix.dirname(path) : "",
            groups,
            "edit",
            "catalog",
          ),
        );
        if (files.length === 0 && args.path) {
          return json({ files, total: 0, note: `No files under ${args.path}, list the repository without path` });
        }
        if (files.length <= listLimit) return json({ files, total: files.length });
        return json({
          files: files.slice(0, listLimit),
          total: files.length,
          note: `Showing ${listLimit} of ${files.length} files, pass path to narrow the listing`,
        });
      },
    );

    server.registerTool(
      "read_repo_file",
      {
        title: "Read repository file",
        description:
          "Read one text file of the template repository, e.g. a Typst package under packages/. Returns the raw file content as plain text, not JSON, so it can serve as old_text for edit_template_file. get_template returns a template's schema.json, main.typ and example.json in one call; list_repo_files lists the existing paths.",
        inputSchema: z.object({ templateRepoId, path: filePath, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = project(args.templateRepoId);
        const dir = args.branch ? await projectBranchDir(repo, actor.userId, args.branch) : repo.dir;
        await repoPath(dir, args.path);
        project(args.templateRepoId, args.path);
        return { content: [{ type: "text", text: await readText({ ...repo, dir }, args.path) }] };
      },
    );

    server.registerTool(
      "validate_payload",
      {
        title: "Validate payload",
        description:
          "Check form data against a template's schema.json without rendering. Returns JSON { valid, errors }; per error, property is the path of the field in the payload, e.g. .kunde.name, and message a human-readable text. preview_template runs the same validation before it renders.",
        inputSchema: z.object({ templateRepoId, templateId, payload, branch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.templateRepoId, args.branch);
        const errors = validatePayload(templateOf(repo, args.templateId), args.payload, repo.validator);
        return json({ valid: errors.length === 0, errors });
      },
    );

    server.registerTool(
      "preview_template",
      {
        title: "Preview template",
        description:
          "Render a template with the Typst CLI to check layout and content, using payload or, without it, the template's example.json. To test a variant, pass only the difference as overrides. Returns a plain text summary with the page count, then per page a text block starting with the marker '[page i/n]' and the page text (pdftotext -layout) followed by its PNG image. pdfStandardCheck renders the PDF/A-3b, extracts the text from it and adds the PDF/UA-1 result of the Typst CLI to the summary; the veraPDF check of a template CI is not included. Invalid data returns the JSON { valid, errors } of validate_payload; compile errors cite repository-relative paths.",
        inputSchema: z.object({
          templateRepoId,
          templateId,
          payload: payload.optional(),
          overrides: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              "Changes to payload or example.json as JSON Merge Patch (RFC 7396): objects are merged, null removes a field, arrays are replaced as a whole",
            ),
          branch,
          pdfStandardCheck: z.boolean().optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const repo = await repoFor(args.templateRepoId, args.branch);
        const template = templateOf(repo, args.templateId);
        const base = args.payload ?? JSON.parse(await readText(repo, `${template.path}/example.json`));
        const data = args.overrides ? mergePatch(base, args.overrides) : base;
        const errors = validatePayload(template, data, repo.validator);
        if (errors.length > 0) return { ...json({ valid: false, errors }), isError: true };
        const pages = await preview(repo, template, data, args.pdfStandardCheck ?? false);
        const summary = [`${pages.length} page(s)`];
        if (args.pdfStandardCheck) {
          const accessible = await render(repo, template, data, "ua-1").then(() => "ok", errorMessage);
          summary.push("PDF/A-3b: ok", `PDF/UA-1: ${accessible}`);
        }
        return {
          content: [
            { type: "text", text: summary.join("\n") },
            ...pages.flatMap(({ text, png }, index) => [
              { type: "text" as const, text: `[page ${index + 1}/${pages.length}]\n${text}` },
              { type: "image" as const, data: png, mimeType: "image/png" },
            ]),
          ],
        };
      },
    );

    server.registerTool(
      "create_project_branch",
      {
        title: "Create or resume project branch",
        description: `Create or resume the signed-in user's isolated working copy of a project branch. A new name branches from the published branch; the user's own pushed branch is cloned from the remote (resumed: true). An existing local working copy is returned unchanged, uncommitted files included (resumed: true). Returns JSON { branch, baseCommitSha, resumed }; baseCommitSha is the commit diff_project_branch compares against.`,
        inputSchema: z.object({
          templateRepoId,
          branch: z.string().describe("Branch name mcp/<name>, e.g. mcp/kunde-a"),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      },
      async (args) => {
        const result = await createProjectBranch(project(args.templateRepoId), actor.userId, args.branch);
        await audit?.({
          actorId: actor.userId,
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
        title: "Write file",
        description:
          "Write a UTF-8 text file into a project branch, creating directories as needed and replacing any existing content; JSON files must parse. Returns JSON { branch, path }. Fits new files and complete rewrites; edit_template_file changes one passage, delete_template_file removes a file. Changes stay in the working copy until commit_project_branch.",
        inputSchema: z.object({ templateRepoId, branch: projectBranch, path: filePath, content: z.string() }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      },
      async (args) => {
        await writeProjectFile(
          project(args.templateRepoId, args.path),
          actor.userId,
          args.branch,
          args.path,
          args.content,
        );
        await audit?.({ actorId: actor.userId, channel: "mcp", action: "mcp.branch", outcome: "succeeded" });
        return json({ branch: args.branch, path: args.path });
      },
    );

    server.registerTool(
      "edit_template_file",
      {
        title: "Edit file",
        description:
          "Replace one exact text passage in an existing file of a project branch. old_text must occur exactly once; otherwise the file stays unchanged and the error names the match count. JSON files must still parse afterwards. Returns JSON { branch, path }. Fits small changes; write_template_file fits new files and complete rewrites, read_repo_file shows the current text to copy old_text from. Changes stay in the working copy until commit_project_branch.",
        inputSchema: z.object({
          templateRepoId,
          branch: projectBranch,
          path: filePath,
          old_text: z.string().min(1).describe("Exact text to replace, unique within the file"),
          new_text: z.string().describe("Replacement text, empty to remove old_text"),
        }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      },
      async (args) => {
        await editProjectFile(
          project(args.templateRepoId, args.path),
          actor.userId,
          args.branch,
          args.path,
          args.old_text,
          args.new_text,
        );
        await audit?.({ actorId: actor.userId, channel: "mcp", action: "mcp.branch", outcome: "succeeded" });
        return json({ branch: args.branch, path: args.path });
      },
    );

    server.registerTool(
      "delete_template_file",
      {
        title: "Delete file",
        description:
          "Delete a file from a project branch, e.g. a test file that must not be committed. Files only, no directories; published templates stay untouched until publication in NeoReport. Returns JSON { branch, path }. list_repo_files shows the existing paths; to replace a file's content use write_template_file.",
        inputSchema: z.object({ templateRepoId, branch: projectBranch, path: filePath }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      },
      async (args) => {
        await deleteProjectFile(project(args.templateRepoId, args.path), actor.userId, args.branch, args.path);
        await audit?.({ actorId: actor.userId, channel: "mcp", action: "mcp.branch", outcome: "succeeded" });
        return json({ branch: args.branch, path: args.path });
      },
    );

    server.registerTool(
      "diff_project_branch",
      {
        title: "Show branch diff",
        description:
          "Show every change of a project branch since its base commit from create_project_branch, committed or not. Returns JSON { status, diff } with git status --short and the unified diff. commit_project_branch records the uncommitted part.",
        inputSchema: z.object({ templateRepoId, branch: projectBranch }),
        annotations: { readOnlyHint: true },
      },
      async (args) => json(await diffProjectBranch(project(args.templateRepoId), groups, actor.userId, args.branch)),
    );

    server.registerTool(
      "commit_project_branch",
      {
        title: "Commit project branch",
        description:
          "Commit all uncommitted changes of a project branch as the signed-in user. With push, only this branch goes to the remote, never forced; existing commits are pushed even when nothing new is left to commit. Returns JSON { branch, commitSha, pushed }. diff_project_branch shows the changes beforehand; write_template_file, edit_template_file and delete_template_file make them.",
        inputSchema: z.object({
          templateRepoId,
          branch: projectBranch,
          message: z.string().min(1),
          push: z.boolean().optional(),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      },
      async (args) => {
        const { userId, name, email } = actor;
        const result = await commitProjectBranch(
          project(args.templateRepoId),
          groups,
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

    server.registerTool(
      "submit_project_branch",
      {
        title: "Submit project branch for review",
        description:
          "Submit the exact commitSha from commit_project_branch for independent review in NeoReport. Requires a clean working copy based on the current published branch. A separate push is optional. Returns JSON { sha }. This does not publish.",
        inputSchema: z.object({ templateRepoId, branch: projectBranch, commitSha: reviewSha }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      },
      async (args) =>
        json(
          await submitProjectBranch(database, project(args.templateRepoId), actor.userId, args.branch, args.commitSha),
        ),
    );

    return server;
  });
}

export function mcpRoute() {
  const handler = mcpHandler(recordAudit);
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
      const [user, access] = await Promise.all([internalAdapter.findUserById(sub), membership(sub, database)]);
      if (!user || !access) return Response.json({ error: "Forbidden" }, { status: 403 });
      const groups = await activeGroups(database, user.id);
      try {
        return await handler.fetch(request, {
          authInfo: {
            token: authorization?.token ?? "",
            clientId: azp,
            scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
            extra: {
              groups,
              userId: user.id,
              name: user.name,
              email: user.email,
            },
          },
        });
      } finally {
        await auditAccess(database, groups, user.id, "mcp").catch(() =>
          console.error("Could not audit MCP template access"),
        );
      }
    },
    { resource: mcpResource, requiredScopes: [mcpEditScope] },
  );
}
