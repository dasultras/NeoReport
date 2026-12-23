import {
  DmsConflictError,
  DmsNotFoundError,
  DmsPartialWriteError,
  DmsPermissionError,
  DmsSessionExpiredError,
  DmsValidationError,
  isDmsValue,
  schemaMappings,
  type DmsAdapter,
  type DmsContext,
  type DmsProperties,
  type DmsStoreRequest,
  type DmsStoreResult,
} from "@neoreport/shared/dms";
import { z } from "zod";

export type AlfrescoContext = DmsContext & {
  name: string;
  isFolder: boolean;
  managed: boolean;
  canWrite: boolean;
  locked: boolean;
};

const node = z.object({
  entry: z.object({
    id: z.guid(),
    parentId: z.guid().optional(),
    name: z.string(),
    isFolder: z.boolean(),
    isFile: z.boolean(),
    isLocked: z.boolean().optional(),
    aspectNames: z.array(z.string()).default([]),
    allowableOperations: z.array(z.string()).default([]),
    properties: z.record(z.string(), z.unknown()).default({}),
  }),
});
const search = z.object({ list: z.object({ entries: z.array(z.object({ entry: z.object({ id: z.guid() }) })) }) });
const version = z.object({ entry: z.object({ versionComment: z.string().nullish() }) });
const nodes = "/alfresco/versions/1/nodes";
const managedAspect = "nr:managed";
const renderTag = "nr:renderId";
const repoTag = "nr:templateRepoId";
const templateTag = "nr:templateId";
const writable = new Set(["nr:customer", "nr:customerNumber", "nr:invoiceNumber", "nr:invoiceDate", "nr:costCenter"]);

function nodePath(id: string): string {
  if (!z.guid().safeParse(id).success) throw new DmsNotFoundError("Invalid Alfresco node ID");
  return `${nodes}/${id}`;
}

function versionPath(id: string): string {
  if (!/^\d+\.\d+$/.test(id)) throw new DmsNotFoundError("Invalid Alfresco version ID");
  return `/versions/${id}`;
}

function json(method: "POST" | "PUT", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

type AlfrescoReceipt = DmsStoreResult & { fileName: string };

function receipt({ objectId, name, versionId, href }: AlfrescoContext): AlfrescoReceipt {
  return { objectId, fileName: name, versionId, href };
}

function requireTemplate({ template }: AlfrescoContext, input: DmsStoreRequest): void {
  if (!template || template.templateRepoId !== input.templateRepoId || template.templateId !== input.templateId) {
    throw new DmsConflictError("The Alfresco document does not belong to this template");
  }
}

export function createAlfrescoAdapter({
  baseUrl,
  appUrl,
  accessToken,
}: {
  baseUrl: string;
  appUrl: string;
  accessToken: (headers: Headers) => Promise<string>;
}) {
  const api = `${baseUrl.replace(/\/+$/, "")}/api/-default-/public`;
  const app = appUrl.replace(/\/+$/, "");
  const repository = `${app}/#/repository`;
  const activeUpdates = new Set<string>();

  async function request(headers: Headers, path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(`${api}${path}`, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: { ...init.headers, Authorization: `Bearer ${await accessToken(headers)}` },
    });
    if (response.status === 401) throw new DmsSessionExpiredError(app);
    if (response.status === 403) throw new DmsPermissionError("Alfresco denied access");
    if (response.status === 404) throw new DmsNotFoundError("Alfresco node or version not found");
    if ([409, 412, 423].includes(response.status)) throw new DmsConflictError("Alfresco node conflict");
    if (!response.ok) throw new Error(`Alfresco ${init.method ?? "GET"} failed with ${response.status}`);
    return response;
  }

  async function readNode(response: Response): Promise<AlfrescoContext> {
    const { entry } = node.parse(await response.json());
    const { id, parentId, name, isFolder, isFile, aspectNames, allowableOperations } = entry;
    const properties: DmsProperties = {};
    for (const [key, value] of Object.entries(entry.properties)) {
      if (isDmsValue(value)) properties[key] = value;
    }
    const label = properties["cm:versionLabel"];
    const locked = entry.isLocked === true;
    const managed = isFile && aspectNames.includes(managedAspect);
    const templateRepoId = properties[repoTag];
    const templateId = properties[templateTag];
    return {
      objectId: id,
      name,
      isFolder,
      properties,
      locked,
      managed,
      template:
        managed && typeof templateRepoId === "string" && typeof templateId === "string"
          ? { templateRepoId, templateId }
          : undefined,
      canWrite: !locked && (isFolder || isFile) && allowableOperations.includes(isFolder ? "create" : "update"),
      versionId: isFile && typeof label === "string" ? label : undefined,
      href: isFolder ? `${repository}/${id}` : parentId ? `${repository}/${parentId}/(viewer:view/${id})` : undefined,
    };
  }

  async function getContext(headers: Headers, objectId: string): Promise<AlfrescoContext> {
    return readNode(await request(headers, `${nodePath(objectId)}?include=allowableOperations,isLocked`));
  }

  async function store(headers: Headers, input: DmsStoreRequest): Promise<AlfrescoReceipt> {
    const { renderId, parentId, objectId, expectedVersion, fileName, pdf, target } = input;
    const properties: Record<string, string> = {
      [renderTag]: renderId,
      [repoTag]: input.templateRepoId,
      [templateTag]: input.templateId,
    };
    const mapped = { ...input.properties };
    if (target === "version") {
      for (const { read, write } of schemaMappings(input.schema)) {
        if (write && read === write) mapped[write] ??= "";
      }
    }
    for (const [property, value] of Object.entries(mapped)) {
      if (property === repoTag || property === templateTag) continue;
      if (!writable.has(property) || Array.isArray(value)) {
        throw new DmsValidationError([{ property, message: "Expected a single writable Alfresco property" }]);
      }
      properties[property] = String(value);
    }

    if (target === "create") {
      if (!parentId) throw new DmsConflictError("Alfresco requires a parent folder");
      const parent = await getContext(headers, parentId);
      if (!parent.isFolder) throw new DmsConflictError("The target is not an Alfresco folder");
      if (!parent.canWrite) throw new DmsPermissionError("Cannot create files in the Alfresco folder");
      const form = new FormData();
      form.set("filedata", new Blob([pdf], { type: "application/pdf" }), fileName);
      form.set("aspectNames", managedAspect);
      for (const [key, value] of Object.entries(properties)) form.set(key, value);
      const path = nodePath(parentId);
      // WHY: Alfresco search can lag behind writes, so a retry must collide on the same name.
      const alternative = `${fileName.replace(/\.pdf$/i, "")}-${renderId.slice(0, 8)}.pdf`;
      async function upload(name: string): Promise<AlfrescoReceipt | undefined> {
        form.set("name", name);
        try {
          const created = await request(headers, `${path}/children`, { method: "POST", body: form });
          return receipt(await readNode(created));
        } catch (error) {
          if (!(error instanceof DmsConflictError)) throw error;
          const existing = await readNode(await request(headers, `${path}?relativePath=${encodeURIComponent(name)}`));
          if (existing.managed && existing.properties[renderTag] === renderId) return receipt(existing);
        }
      }
      const uploaded = (await upload(fileName)) ?? (await upload(alternative));
      if (!uploaded) throw new DmsConflictError("Alfresco file name already exists");
      return uploaded;
    }

    if (!objectId || !expectedVersion) throw new DmsConflictError("An Alfresco document and version are required");
    const path = nodePath(objectId);
    if (activeUpdates.has(path)) throw new DmsConflictError("The Alfresco document is being updated");
    activeUpdates.add(path);
    let stored: DmsStoreResult | undefined;
    try {
      const current = await getContext(headers, objectId);
      requireTemplate(current, input);
      if (current.properties[renderTag] === renderId) return receipt(current);
      if (current.locked) throw new DmsConflictError("The Alfresco document is locked");
      if (!current.canWrite) throw new DmsPermissionError("Cannot update the Alfresco document");

      const lock = json("POST", { type: "ALLOW_OWNER_CHANGES", timeToExpire: 120 });
      const acquired = await request(headers, `${path}/lock`, lock);
      try {
        const locked = await readNode(acquired);
        requireTemplate(locked, input);
        const comment = `NeoReport ${renderId}`;
        if (locked.versionId === expectedVersion) {
          const content = await request(
            headers,
            `${path}/content?majorVersion=true&comment=${encodeURIComponent(comment)}`,
            {
              method: "PUT",
              body: pdf,
              headers: { "Content-Type": "application/pdf" },
            },
          );
          stored = { objectId, href: current.href };
          stored = receipt(await readNode(content));
        } else {
          // WHY: a failed metadata update leaves only the version comment as proof of the PDF write.
          if (!locked.versionId) throw new DmsConflictError("The Alfresco document has no version");
          const latest = await request(headers, `${path}${versionPath(locked.versionId)}`);
          if (version.parse(await latest.json()).entry.versionComment !== comment) {
            throw new DmsConflictError("The Alfresco version changed");
          }
          stored = receipt(locked);
        }
        // UPSTREAM: missing properties remain unchanged in ACS, null clears the value.
        const patch = Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, value || null]));
        const updated = await request(headers, path, json("PUT", { properties: patch }));
        return receipt(await readNode(updated));
      } finally {
        await request(headers, `${path}/unlock`, json("POST", {}));
      }
    } catch (error) {
      if (stored)
        throw new DmsPartialWriteError(
          stored,
          "Alfresco saved the PDF but did not complete the update",
          "Alfresco stored the PDF but could not complete the update",
          error,
        );
      throw error;
    } finally {
      activeUpdates.delete(path);
    }
  }

  return {
    name: "alfresco",
    getContext,
    store,
    async getDocumentPdf(headers, objectId, { versionId }) {
      const path = `${nodePath(objectId)}${versionId === undefined ? "" : versionPath(versionId)}/content`;
      return (await request(headers, path)).arrayBuffer();
    },
    async findByUniqueTag(headers, renderId) {
      const query = { language: "afts", query: `=${renderTag}:"${z.uuid().parse(renderId)}"` };
      const response = await request(
        headers,
        "/search/versions/1/search",
        json("POST", { query, paging: { maxItems: 1 } }),
      );
      const [match] = search.parse(await response.json()).list.entries;
      if (!match) return;
      const current = await getContext(headers, match.entry.id);
      if (current.managed && current.properties[renderTag] === renderId) return receipt(current);
    },
  } satisfies DmsAdapter;
}
