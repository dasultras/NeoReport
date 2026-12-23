import { describe, expect, test } from "bun:test";
import { DmsNotFoundError, DmsUploadUnknownError, type DmsStoreRequest } from "@neoreport/shared/dms";
import { createPaperlessAdapter } from "./index";

type Handler = (request: Request) => Response | Promise<Response>;

const baseUrl = "http://paperless:8000/";
const headers = new Headers();
const renderId = "6f9c2f4e-8a51-4c1e-9d1e-3c2b8f0a7d11";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function page(results: unknown[]): Response {
  return json({ count: results.length, results });
}

function fakePaperless(routes: Record<string, Handler | Handler[]>) {
  const requests: Request[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(new Request(url, init));
    const { pathname, search } = new URL(request.url);
    const route = routes[`${request.method} ${pathname}${search}`] ?? routes[`${request.method} ${pathname}`];
    const handler = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    return handler ? handler(request) : json({ detail: "Not found." }, 404);
  };
  return { requests, adapter: createPaperlessAdapter({ baseUrl, token: "secret", fetchImpl }) };
}

const storeRequest: DmsStoreRequest = {
  templateRepoId: "demo",
  templateId: "rechnung",
  schema: {},
  renderId,
  target: "create",
  fileName: "rechnung.pdf",
  pdf: await new Blob(["%PDF-1.7"]).arrayBuffer(),
  properties: {
    title: "RE-2026-0001",
    created: "2026-12-10",
    correspondent: "Hofmann Bau GmbH",
    Kostenstelle: "4711",
    Hinweise: ["verzug", "aufbewahrung"],
    Zahlungsziel: 14,
    Leistungsdatum: "2026-12-01",
  },
};

const tagQuery = `GET /api/tags/?name__iexact=neoreport%3A${renderId}`;
const documentByTag = `GET /api/documents/?tags__name__iexact=neoreport%3A${renderId}&fields=id`;

describe("Paperless-ngx adapter", () => {
  test.each<[string, boolean, Handler]>([
    ["a gateway timeout", true, () => new Response("Gateway Timeout", { status: 504 })],
    ["a dropped connection", true, () => Promise.reject(new Error("socket closed"))],
    ["an unreadable success response", true, () => new Response("<html>")],
    ["a rejected upload", false, () => json({ document: ["Unsupported file type"] }, 400)],
  ])("reports %s as unknown upload outcome: %p", async (_, unknown, upload) => {
    const { adapter } = fakePaperless({
      [documentByTag]: () => page([]),
      [tagQuery]: () => page([{ id: 7, name: `neoreport:${renderId}` }]),
      "POST /api/documents/post_document/": upload,
    });
    const error = await adapter.store(headers, { ...storeRequest, properties: {} }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof DmsUploadUnknownError).toBe(unknown);
  });

  test("uploads the PDF with uniqueTag and mapped fields and waits for the consumption task", async () => {
    const { requests, adapter } = fakePaperless({
      [documentByTag]: () => page([]),
      [tagQuery]: () => page([]),
      "POST /api/tags/": () => json({ id: 7, name: `neoreport:${renderId}` }, 201),
      "GET /api/correspondents/?name__iexact=Hofmann%20Bau%20GmbH": () => page([]),
      "POST /api/correspondents/": () => json({ id: 3, name: "Hofmann Bau GmbH" }, 201),
      "GET /api/custom_fields/?name__iexact=Kostenstelle": () =>
        page([{ id: 1, name: "Kostenstelle", data_type: "string" }]),
      "GET /api/custom_fields/?name__iexact=Hinweise": () => page([]),
      "GET /api/custom_fields/?name__iexact=Zahlungsziel": () => page([]),
      "GET /api/custom_fields/?name__iexact=Leistungsdatum": () => page([]),
      "POST /api/custom_fields/": async (request) => {
        const body = (await request.json()) as Record<string, unknown>;
        const ids: Record<string, number> = { Hinweise: 2, Zahlungsziel: 4, Leistungsdatum: 6 };
        return json({ id: ids[String(body.name)] ?? 99, ...body }, 201);
      },
      "POST /api/documents/post_document/": () => json("task-1"),
      "GET /api/tasks/?task_id=task-1": [
        () => page([{ task_id: "task-1", status: "started", result_data: null }]),
        () => page([{ task_id: "task-1", status: "success", result_data: { document_id: 42 } }]),
      ],
    });

    const tasks: string[] = [];
    expect(
      await adapter.store(headers, storeRequest, async (id) => {
        tasks.push(id);
      }),
    ).toEqual({
      objectId: "42",
      href: "http://paperless:8000/documents/42/details",
    });

    expect(tasks).toEqual(["task-1"]);
    expect(requests.every((request) => request.headers.get("authorization") === "Token secret")).toBe(true);
    expect(requests[0]?.headers.get("accept")).toBe("application/json; version=10");
    const created = await Promise.all(
      requests
        .filter((request) => request.method === "POST" && !request.url.includes("post_document"))
        .map(async (request) => [new URL(request.url).pathname, await request.json()]),
    );
    expect(created).toContainEqual(["/api/tags/", { name: `neoreport:${renderId}`, matching_algorithm: 0 }]);
    expect(created).toContainEqual(["/api/correspondents/", { name: "Hofmann Bau GmbH", matching_algorithm: 0 }]);
    expect(created).toContainEqual(["/api/custom_fields/", { name: "Hinweise", data_type: "string" }]);
    expect(created).toContainEqual(["/api/custom_fields/", { name: "Zahlungsziel", data_type: "float" }]);
    expect(created).toContainEqual(["/api/custom_fields/", { name: "Leistungsdatum", data_type: "date" }]);

    const upload = await requests.find((request) => request.url.endsWith("/post_document/"))!.formData();
    const document = upload.get("document");
    expect(document).toBeInstanceOf(File);
    expect((document as File).name).toBe("rechnung.pdf");
    expect(await (document as File).text()).toBe("%PDF-1.7");
    expect(upload.get("title")).toBe("RE-2026-0001");
    expect(upload.get("created")).toBe("2026-12-10");
    expect(upload.get("correspondent")).toBe("3");
    expect(upload.getAll("tags")).toEqual(["7"]);
    expect(JSON.parse(String(upload.get("custom_fields")))).toEqual({
      1: "4711",
      2: "verzug, aufbewahrung",
      4: 14,
      6: "2026-12-01",
    });
  });

  test("returns the existing document instead of uploading a duplicate", async () => {
    const { requests, adapter } = fakePaperless({ [documentByTag]: () => page([{ id: 42 }]) });

    expect(await adapter.store(headers, storeRequest)).toEqual({
      objectId: "42",
      href: "http://paperless:8000/documents/42/details",
    });
    expect(requests).toHaveLength(1);
  });

  test("finds documents by uniqueTag", async () => {
    const { adapter } = fakePaperless({ [documentByTag]: () => page([]) });

    expect(await adapter.findByUniqueTag(headers, renderId)).toBeUndefined();
  });

  test("reports a failed consumption task", async () => {
    const { adapter } = fakePaperless({
      [documentByTag]: () => page([]),
      [tagQuery]: () => page([{ id: 7, name: `neoreport:${renderId}` }]),
      "POST /api/documents/post_document/": () => json("task-2"),
      "GET /api/tasks/?task_id=task-2": () =>
        page([{ task_id: "task-2", status: "failure", result_data: { error_message: "Not a PDF" } }]),
    });

    await expect(adapter.store(headers, { ...storeRequest, properties: {} })).rejects.toThrow("Not a PDF");
  });

  test("rejects new versions of existing documents", async () => {
    const { adapter } = fakePaperless({ [documentByTag]: () => page([]) });

    await expect(adapter.store(headers, { ...storeRequest, target: "version", objectId: "42" })).rejects.toThrow(
      "only creates new documents",
    );
  });

  test("reads standard fields and custom fields by name as DMS context", async () => {
    const { adapter } = fakePaperless({
      "GET /api/documents/42/": () =>
        json({
          id: 42,
          title: "RE-2026-0001",
          created: "2026-12-10",
          correspondent: 3,
          document_type: null,
          tags: [7],
          custom_fields: [
            { field: 1, value: "4711" },
            { field: 4, value: 14 },
            { field: 5, value: null },
          ],
        }),
      "GET /api/correspondents/3/": () => json({ id: 3, name: "Hofmann Bau GmbH" }),
      "GET /api/custom_fields/?id__in=1,4,5&page_size=3": () =>
        page([
          { id: 1, name: "Kostenstelle", data_type: "string" },
          { id: 4, name: "Zahlungsziel", data_type: "integer" },
          { id: 5, name: "Leer", data_type: "string" },
        ]),
    });

    expect(await adapter.getContext(headers, "42")).toEqual({
      objectId: "42",
      href: "http://paperless:8000/documents/42/details",
      properties: {
        title: "RE-2026-0001",
        created: "2026-12-10",
        correspondent: "Hofmann Bau GmbH",
        Kostenstelle: "4711",
        Zahlungsziel: 14,
      },
    });
  });

  test("downloads the original file, never the OCR archive copy", async () => {
    const { requests, adapter } = fakePaperless({
      "GET /api/documents/42/download/": () =>
        new Response("%PDF-1.7", { headers: { "Content-Type": "application/pdf" } }),
    });

    expect(new TextDecoder().decode(await adapter.getDocumentPdf(headers, "42", { versionId: "43" }))).toBe("%PDF-1.7");
    expect(new URL(requests[0]!.url).search).toBe("?original=true&version=43");
  });

  test("rebuilds a receipt without asking Paperless", async () => {
    const { requests, adapter } = fakePaperless({});

    expect(await adapter.getReceipt(headers, "42")).toEqual({
      objectId: "42",
      href: "http://paperless:8000/documents/42/details",
    });
    expect(requests).toHaveLength(0);
  });

  test("throws DmsNotFoundError on 404 responses and non-numeric Paperless document ids", async () => {
    const { requests, adapter } = fakePaperless({});

    await expect(adapter.getContext(headers, "42")).rejects.toBeInstanceOf(DmsNotFoundError);
    await expect(adapter.getContext(headers, "../tags")).rejects.toBeInstanceOf(DmsNotFoundError);
    expect(requests).toHaveLength(1);
  });
});
