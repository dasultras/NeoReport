import {
  DmsNotFoundError,
  isDmsValue,
  type DmsAdapter,
  type DmsProperties,
  type DmsStoreRequest,
  type DmsStoreResult,
  type DmsValue,
} from "@neoreport/shared/dms";
import { z } from "zod";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const named = z.object({ id: z.number(), name: z.string() });
const pageOf = <T extends z.ZodType>(item: T) => z.object({ results: z.array(item) });
const task = z.object({
  status: z.string(),
  result_data: z
    .object({ document_id: z.number().optional(), error_message: z.string().optional(), reason: z.string().optional() })
    .nullable(),
});
const document = z.object({
  id: z.number(),
  title: z.string(),
  created: z.string().nullable(),
  correspondent: z.number().nullable(),
  document_type: z.number().nullable(),
  custom_fields: z.array(z.object({ field: z.number(), value: z.unknown() })),
});

const taxonomies = { correspondent: "correspondents", document_type: "document_types" } as const;
const pollIntervalMs = 250;
const pollAttempts = 240;
const uploadTimeoutMs = 60_000;

function customFieldType(value: DmsValue): string {
  if (typeof value === "boolean") return "boolean";
  // WHY: Paperless custom field data types are immutable after creation, so numbers must allow decimals
  if (typeof value === "number") return "float";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return "date";
  return "string";
}

function documentPath(objectId: string): string {
  if (!/^\d+$/.test(objectId)) throw new DmsNotFoundError(`Invalid Paperless-ngx document id: ${objectId}`);
  return `/api/documents/${objectId}/`;
}

export class PaperlessTaskFailedError extends Error {}
export class PaperlessUploadUnknownError extends Error {}
class PaperlessRejectedError extends Error {}

type PaperlessAdapter = Omit<DmsAdapter, "store"> & {
  href(id: string): string;
  taskResult(taskId: string): Promise<DmsStoreResult | undefined>;
  store(
    headers: Headers,
    request: DmsStoreRequest,
    accepted?: (taskId: string) => Promise<void>,
  ): Promise<DmsStoreResult>;
};

export function createPaperlessAdapter({
  baseUrl,
  token,
  fetchImpl = fetch,
}: {
  baseUrl: string;
  token: string;
  fetchImpl?: Fetch;
}): PaperlessAdapter {
  const origin = baseUrl.replace(/\/+$/, "");
  const href = (id: number | string) => `${origin}/documents/${id}/details`;

  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetchImpl(`${origin}${path}`, {
      ...init,
      headers: { Authorization: `Token ${token}`, Accept: "application/json; version=10", ...init.headers },
    });
    if (response.status === 404) {
      throw new DmsNotFoundError(`Paperless-ngx ${init.method ?? "GET"} ${path} returned 404`);
    }
    if (!response.ok) {
      const Failure = response.status < 500 ? PaperlessRejectedError : Error;
      throw new Failure(
        `Paperless-ngx ${init.method ?? "GET"} ${path} failed with ${response.status}: ${await response.text()}`,
      );
    }
    return response;
  }

  async function get<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>> {
    return schema.parse(await (await request(path)).json());
  }

  async function post<T extends z.ZodType>(path: string, body: unknown, schema: T): Promise<z.infer<T>> {
    const init = { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
    return schema.parse(await (await request(path, init)).json());
  }

  async function findOrCreate(collection: string, name: string, create: Record<string, unknown>): Promise<number> {
    const query = `/api/${collection}/?name__iexact=${encodeURIComponent(name)}`;
    const [found] = (await get(query, pageOf(named))).results;
    return found?.id ?? (await post(`/api/${collection}/`, { name, ...create }, named)).id;
  }

  // WHY: Paperless auto-assigns tags and correspondents to unrelated documents unless matching is off
  const findOrCreateTaxonomy = (collection: string, name: string) =>
    findOrCreate(collection, name, { matching_algorithm: 0 });

  async function findByUniqueTag(_headers: Headers, renderId: string): Promise<DmsStoreResult | undefined> {
    const tag = encodeURIComponent(`neoreport:${renderId}`);
    const [found] = (
      await get(`/api/documents/?tags__name__iexact=${tag}&fields=id`, pageOf(z.object({ id: z.number() })))
    ).results;
    return found && { objectId: String(found.id), href: href(found.id) };
  }

  async function taskResult(taskId: string): Promise<DmsStoreResult | undefined> {
    const [state] = (await get(`/api/tasks/?task_id=${encodeURIComponent(taskId)}`, pageOf(task))).results;
    const documentId = state?.result_data?.document_id;
    if (state?.status === "success" && documentId !== undefined)
      return { objectId: String(documentId), href: href(documentId) };
    if (state && ["success", "failure", "revoked"].includes(state.status)) {
      const reason = state.result_data?.error_message ?? state.result_data?.reason ?? state.status;
      throw new PaperlessTaskFailedError(`Paperless-ngx could not consume the document: ${reason}`);
    }
    return undefined;
  }

  async function waitForDocument(taskId: string, attempt = 0): Promise<DmsStoreResult> {
    const stored = await taskResult(taskId);
    if (stored) return stored;
    if (attempt >= pollAttempts) throw new Error(`Paperless-ngx did not finish task ${taskId} in time`);
    await Bun.sleep(pollIntervalMs);
    return waitForDocument(taskId, attempt + 1);
  }

  async function uploadFields(properties: DmsProperties): Promise<[string, string][]> {
    const customFields: Record<number, DmsValue> = {};
    const fields = await Promise.all(
      Object.entries(properties).map(async ([name, value]): Promise<[string, string][]> => {
        if (name === "title") return [["title", String(value).slice(0, 128)]];
        if (name === "created") return [["created", String(value).slice(0, 10)]];
        if (name === "correspondent" || name === "document_type") {
          return [[name, String(await findOrCreateTaxonomy(taxonomies[name], String(value)))]];
        }
        const id = await findOrCreate("custom_fields", name, { data_type: customFieldType(value) });
        customFields[id] = Array.isArray(value) ? value.join(", ") : value;
        return [];
      }),
    );
    return Object.keys(customFields).length > 0
      ? [...fields.flat(), ["custom_fields", JSON.stringify(customFields)]]
      : fields.flat();
  }

  const store: PaperlessAdapter["store"] = async (
    headers,
    { renderId, target, fileName, pdf, properties },
    accepted,
  ) => {
    const existing = await findByUniqueTag(headers, renderId);
    if (existing) return existing;
    if (target !== "create") throw new Error("The Paperless-ngx adapter only creates new documents");

    const [tagId, fields] = await Promise.all([
      findOrCreateTaxonomy("tags", `neoreport:${renderId}`),
      uploadFields(properties),
    ]);
    const form = new FormData();
    form.append("document", new Blob([pdf], { type: "application/pdf" }), fileName);
    form.append("tags", String(tagId));
    for (const [name, value] of fields) form.append(name, value);
    const signal = AbortSignal.timeout(uploadTimeoutMs);
    const taskId = await request("/api/documents/post_document/", { method: "POST", body: form, signal })
      .then(async (response) =>
        z
          .string()
          .min(1)
          .parse(await response.json()),
      )
      .catch((error: unknown) => {
        // INVARIANT: only a 4xx proves that Paperless did not queue the document.
        if (error instanceof PaperlessRejectedError || error instanceof DmsNotFoundError) throw error;
        throw new PaperlessUploadUnknownError("Paperless-ngx did not confirm the upload", { cause: error });
      });
    await accepted?.(taskId);
    return waitForDocument(taskId);
  };

  return {
    name: "paperless",
    href,
    taskResult,
    findByUniqueTag,
    store,
    async getContext(_headers, objectId) {
      const doc = await get(documentPath(objectId), document);
      const ids = doc.custom_fields.map(({ field }) => field);
      const [correspondent, documentType, fields] = await Promise.all([
        doc.correspondent === null ? undefined : get(`/api/correspondents/${doc.correspondent}/`, named),
        doc.document_type === null ? undefined : get(`/api/document_types/${doc.document_type}/`, named),
        ids.length === 0
          ? []
          : get(`/api/custom_fields/?id__in=${ids.join(",")}&page_size=${ids.length}`, pageOf(named)).then(
              ({ results }) => results,
            ),
      ]);
      const names = new Map(fields.map(({ id, name }) => [id, name]));
      const properties: DmsProperties = { title: doc.title };
      if (doc.created) properties.created = doc.created;
      if (correspondent) properties.correspondent = correspondent.name;
      if (documentType) properties.document_type = documentType.name;
      for (const { field, value } of doc.custom_fields) {
        const name = names.get(field);
        if (name && isDmsValue(value)) properties[name] = value;
      }
      return { objectId: String(doc.id), href: href(doc.id), properties };
    },
    async getDocumentPdf(_headers, objectId, { versionId }) {
      // WHY: without original=true Paperless serves its OCR archive copy, which lacks the embedded envelope
      const query = versionId ? `?original=true&version=${encodeURIComponent(versionId)}` : "?original=true";
      return (await request(`${documentPath(objectId)}download/${query}`)).arrayBuffer();
    },
  };
}
