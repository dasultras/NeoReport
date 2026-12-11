import { beforeEach, describe, expect, test } from "bun:test";
import { DmsConflictError, DmsNotFoundError, DmsSessionExpiredError, DmsValidationError } from "@neoreport/shared/dms";
import { createFakeDvelop, fakeGroups, fakeObjects, fakeRepoId, fakeSessions } from "./fake-dvelop";
import {
  type Binding,
  contextProperties,
  createDvelopAdapter,
  findCategory,
  isFolder,
  isLocalPath,
  matchesCreate,
  matchesEdit,
  writeProperties,
} from "./index";

let fake: ReturnType<typeof createFakeDvelop>;
const baseUrl = "https://dms.example.test";
const adapter = createDvelopAdapter({
  baseUrl,
  appPath: "/neoreport",
  fetchImpl: (url, init) => fake.fetch(new Request(url, init)),
});
const pdf = new TextEncoder().encode("%PDF-1.7 NeoReport").buffer as ArrayBuffer;

function fields(promise: Promise<void>) {
  return promise.then(
    () => [],
    (error: unknown) => (error instanceof DmsValidationError ? error.fields : [String(error)]),
  );
}

function session(token: string): Headers {
  return new Headers({ Cookie: `theme=dark; AuthSessionId=${encodeURIComponent(token)}` });
}

const invoice: Binding = {
  bindingId: "rechnung-ausgang",
  templateId: "rechnung",
  sourceCategories: ["customer_file", "outgoing_invoice"],
  targetCategory: "outgoing_invoice",
  propertyFilters: [{ property: "Aktenzeichen", pattern: "^KD-" }],
  properties: { Kostenstelle: "cost_center", title: "invoice_number" },
};
const copy: Binding = {
  ...invoice,
  bindingId: "rechnung-kopie",
  targetCategory: "KORR",
  propertyFilters: [],
};

beforeEach(() => {
  fake = createFakeDvelop();
});

describe("silent SSO", () => {
  test("validates the AuthSessionId cookie and a bearer token against the Identityprovider", async () => {
    expect(await adapter.validateSession(session(fakeSessions.admin))).toEqual({
      id: "u-ada",
      name: "Ada Admin",
      email: "ada@dvelop.test",
      groups: [fakeGroups.admin],
    });
    const bearer = new Headers({ Authorization: `Bearer ${fakeSessions.reader}` });
    expect((await adapter.validateSession(bearer)).groups).toEqual([fakeGroups.reader]);
    expect(adapter.hasSession(new Headers())).toBe(false);
  });

  test("an expired session yields a login URL with a local redirect", async () => {
    const error = await adapter
      .validateSession(session("expired"), "/neoreport/api/v1/dms/dvelop/client?repoId=r&docId=d&mode=create")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DmsSessionExpiredError);
    expect((error as DmsSessionExpiredError).loginUrl).toBe(
      `/identityprovider/login?redirect=${encodeURIComponent("/neoreport/api/v1/dms/dvelop/client?repoId=r&docId=d&mode=create")}`,
    );
  });

  test.each(["https://evil.example/", "//evil.example/", "/\\evil.example", "javascript:alert(1)", "relative"])(
    "rejects the external login redirect %s",
    (redirect) => {
      expect(isLocalPath(redirect)).toBe(false);
      expect(adapter.loginUrl(redirect)).toBe(`/identityprovider/login?redirect=${encodeURIComponent("/neoreport/")}`);
    },
  );
});

describe("context and bindings", () => {
  test("reads a folder with its category, properties and folder type", async () => {
    const headers = session(fakeSessions.writer);
    const [folder, categories] = await Promise.all([
      adapter.getObject(headers, fakeRepoId, fakeObjects.folder),
      adapter.objectDefinitions(headers, fakeRepoId),
    ]);

    expect(folder).toMatchObject({ id: fakeObjects.folder, category: "AKTE" });
    expect(isFolder(folder, categories)).toBe(true);
    expect(contextProperties(folder, findCategory(categories, folder.category)!, invoice)).toEqual({
      Aktenzeichen: "KD-2026-0042",
      Kunde: "Hofmann Bau GmbH",
      Kundennummer: "K-10233",
    });
  });

  test("offers several target categories per template and filters by context properties", async () => {
    const headers = session(fakeSessions.writer);
    const categories = await adapter.objectDefinitions(headers, fakeRepoId);
    const folder = await adapter.getObject(headers, fakeRepoId, fakeObjects.folder);
    const internal = await adapter.getObject(headers, fakeRepoId, fakeObjects.internalFolder);
    const document = await adapter.getObject(headers, fakeRepoId, fakeObjects.plainPdf);

    expect([invoice, copy].filter((binding) => matchesCreate(binding, folder, categories))).toEqual([invoice, copy]);
    expect([invoice, copy].filter((binding) => matchesCreate(binding, internal, categories))).toEqual([copy]);
    expect(isFolder(document, categories)).toBe(false);
    expect(matchesEdit(invoice, "rechnung", document, categories)).toBe(true);
    expect(matchesEdit(copy, "rechnung", document, categories)).toBe(false);
    expect(matchesEdit(invoice, "brief", document, categories)).toBe(false);
  });

  test("maps semantic names to property ids via binding uniqueIds and objdef display names", async () => {
    const categories = await adapter.objectDefinitions(session(fakeSessions.writer), fakeRepoId);
    const target = findCategory(categories, invoice.targetCategory)!;

    expect(
      writeProperties({ Kostenstelle: "4711", title: "RE-1", Kunde: "Hofmann", Unbekannt: "x" }, target, invoice),
    ).toEqual({ values: { "42": ["4711"], "40": ["RE-1"], "31": ["Hofmann"] }, unmapped: ["Unbekannt"] });
  });

  test("does not fall back to a display name when the explicit mapping does not resolve", async () => {
    const headers = session(fakeSessions.writer);
    const categories = await adapter.objectDefinitions(headers, fakeRepoId);
    const target = findCategory(categories, invoice.targetCategory)!;
    const document = await adapter.getObject(headers, fakeRepoId, fakeObjects.plainPdf);
    const binding = { ...invoice, properties: { Rechnungsnummer: "missing_invoice_number" } };

    expect(writeProperties({ Rechnungsnummer: "RE-1" }, target, binding)).toEqual({
      values: {},
      unmapped: ["Rechnungsnummer"],
    });
    expect(contextProperties(document, target, binding)).not.toHaveProperty("Rechnungsnummer");
  });

  test("rejects DMS property values that would lose their slot positions", async () => {
    const sparse = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        const response = await fake.fetch(new Request(url, init));
        if (!new URL(url).searchParams.has("sourceid")) return response;
        const body = (await response.json()) as { sourceProperties: unknown[] };
        return Response.json({ ...body, sourceProperties: [{ key: "42", values: { 1: "4711", 3: "4800" } }] });
      },
    });

    await expect(sparse.getObject(session(fakeSessions.writer), fakeRepoId, fakeObjects.plainPdf)).rejects.toThrow(
      "non-contiguous slots",
    );
  });
});

describe("store", () => {
  test("creates a document in a folder and links it, a retry under the same render id adds no duplicate", async () => {
    const headers = session(fakeSessions.writer);
    const request = {
      renderId: "render-1",
      fileName: "rechnung.pdf",
      pdf,
      categoryId: "RECH",
      properties: { "40": ["RE-1"], "42": ["4711"] },
      parentId: fakeObjects.folder,
    };

    const stored = await adapter.create(headers, fakeRepoId, request);
    expect(stored).toEqual({
      objectId: expect.stringMatching(/^D\d+$/),
      versionId: "1_1",
      href: `${baseUrl}/dms/r/${fakeRepoId}/o2/${stored.objectId}`,
      linked: true,
    });
    expect(fake.state.children.get(fakeObjects.folder)).toEqual(new Set([stored.objectId]));
    expect(fake.state.objects.get(stored.objectId)?.properties).toEqual({ "40": ["RE-1"], "42": ["4711"] });

    expect((await adapter.create(headers, fakeRepoId, request)).objectId).toBe(stored.objectId);
    expect(fake.state.objects.size).toBe(4);
  });

  test("creates from a document without implicit folder link", async () => {
    const stored = await adapter.create(session(fakeSessions.writer), fakeRepoId, {
      renderId: "render-2",
      fileName: "rechnung.pdf",
      pdf,
      categoryId: "RECH",
      properties: {},
    });

    expect(stored.linked).toBeUndefined();
    expect(fake.state.children.get(fakeObjects.folder)?.size).toBe(0);
  });

  test("reports the committed document before reading the version or linking it", async () => {
    const calls: string[] = [];
    const observing = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: (url, init) => {
        calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
        return fake.fetch(new Request(url, init));
      },
    });
    const stored = await observing.create(session(fakeSessions.writer), fakeRepoId, {
      renderId: "with-checkpoint",
      fileName: "rechnung.pdf",
      pdf,
      categoryId: "RECH",
      properties: {},
      parentId: fakeObjects.folder,
      onCommitted: async ({ objectId }: { objectId: string }) => {
        calls.push(`committed ${objectId}`);
      },
    });

    expect(calls.slice(2)).toEqual([
      `committed ${stored.objectId}`,
      `GET /dms/r/${fakeRepoId}/o2m/${stored.objectId}/v`,
      `POST /dms/r/${fakeRepoId}/o2m/${fakeObjects.folder}/children`,
    ]);
  });

  test("classifies a lost response after a DMS write as uncertain", async () => {
    const disconnecting = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        const response = await fake.fetch(new Request(url, init));
        if (init.method === "POST" && new URL(url).pathname.endsWith("/o2m")) throw new Error("connection reset");
        return response;
      },
    });

    await expect(
      disconnecting.create(session(fakeSessions.writer), fakeRepoId, {
        renderId: "lost-response",
        fileName: "rechnung.pdf",
        pdf,
        categoryId: "RECH",
        properties: {},
      }),
    ).rejects.toThrow("d.velop write outcome is unknown");
    expect(fake.state.objects.size).toBe(4);
  });

  test("preserves ignored-property warnings from a successful DMS response", async () => {
    const code = "DmsApp-Mapping-IgnoredNotModifiableDestinationProperty";
    const warning = { code, title: "Ignored source property", data: { sourceItemId: "42", sourceItemValue: "4711" } };
    const warningAdapter = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        const response = await fake.fetch(new Request(url, init));
        if (init.method !== "PUT" || !response.ok) return response;
        return Response.json({ responseDetails: [warning] }, { status: response.status });
      },
    });

    const stored = await warningAdapter.update(session(fakeSessions.writer), fakeRepoId, fakeObjects.plainPdf, {
      fileName: "rechnung.pdf",
      pdf,
      properties: { "42": ["4711"] },
      expectedVersion: "1_1",
    });
    expect(stored).toMatchObject({ objectId: fakeObjects.plainPdf, versionId: "2_2" });
    expect(stored).toHaveProperty("warnings", [{ code, message: "Ignored source property", property: "42" }]);
  });

  test("reports a failed folder link and repairs it without uploading again", async () => {
    const headers = session(fakeSessions.writer);
    fake.state.failLinks = true;
    const stored = await adapter.create(headers, fakeRepoId, {
      renderId: "render-3",
      fileName: "rechnung.pdf",
      pdf,
      categoryId: "RECH",
      properties: {},
      parentId: fakeObjects.folder,
    });
    expect(stored).toMatchObject({ linked: false, linkError: "Keine Berechtigung zum Verknüpfen." });
    expect(fake.state.objects.has(stored.objectId)).toBe(true);

    await expect(adapter.linkToFolder(headers, fakeRepoId, fakeObjects.folder, stored.objectId)).rejects.toThrow(
      "Keine Berechtigung zum Verknüpfen.",
    );
    fake.state.failLinks = false;
    const chunks = fake.state.chunks.size;
    await adapter.linkToFolder(headers, fakeRepoId, fakeObjects.folder, stored.objectId);
    await adapter.linkToFolder(headers, fakeRepoId, fakeObjects.folder, stored.objectId);
    expect(fake.state.children.get(fakeObjects.folder)).toEqual(new Set([stored.objectId]));
    expect(fake.state.chunks.size).toBe(chunks);
    expect(fake.state.objects.size).toBe(4);
  });

  test("stores a new version only on the expected base version, with alteration text", async () => {
    const headers = session(fakeSessions.writer);
    const update = { fileName: "rechnung.pdf", pdf, properties: { "40": ["RE-ALT-2"] }, expectedVersion: "1_1" };

    const stored = await adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, {
      ...update,
      alterationText: "Betrag korrigiert",
    });
    expect(stored).toMatchObject({ objectId: fakeObjects.plainPdf, versionId: "2_2" });
    const versions = await adapter.versions(headers, fakeRepoId, fakeObjects.plainPdf);
    expect(versions.map(({ id, alterationText }) => [id, alterationText])).toEqual([
      ["2_2", "Betrag korrigiert"],
      ["1_1", ""],
    ]);
    expect(new TextDecoder().decode(await adapter.download(headers, versions[0]!.mainblobHref!))).toBe(
      "%PDF-1.7 NeoReport",
    );

    await expect(adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, update)).rejects.toBeInstanceOf(
      DmsConflictError,
    );
    expect(fake.state.objects.get(fakeObjects.plainPdf)?.versions).toHaveLength(2);
  });

  test("accepts only one concurrent update from the same base version", async () => {
    const headers = session(fakeSessions.writer);
    const update = { fileName: "rechnung.pdf", pdf, properties: { "40": ["RE-ALT-2"] }, expectedVersion: "1_1" };

    const [first, second] = await Promise.allSettled([
      adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, update),
      adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, update),
    ]);

    expect(first?.status).toBe("fulfilled");
    expect(second).toMatchObject({ status: "rejected", reason: expect.any(DmsConflictError) });
    expect(fake.state.objects.get(fakeObjects.plainPdf)?.versions).toHaveLength(2);
  });

  test("sends the configured gateway origin and the DMS update media type", async () => {
    const calls: Request[] = [];
    const strict = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: (url, init) => {
        const request = new Request(url, init);
        if (request.method !== "GET") calls.push(request);
        return fake.fetch(request);
      },
    });
    const headers = session(fakeSessions.writer);
    headers.set("Origin", "https://different.example.test");
    await strict.update(headers, fakeRepoId, fakeObjects.plainPdf, {
      fileName: "rechnung.pdf",
      pdf,
      properties: {},
      expectedVersion: "1_1",
    });

    expect(
      calls.map((request) => [request.method, request.headers.get("Origin"), request.headers.get("Content-Type")]),
    ).toEqual([
      ["POST", baseUrl, "application/octet-stream"],
      ["PUT", baseUrl, "application/hal+json"],
    ]);
  });

  test("rejects a stale revision when an external update finishes during the upload", async () => {
    const headers = session(fakeSessions.writer);
    const update = { fileName: "rechnung.pdf", pdf, properties: {}, expectedVersion: "1_1" };
    const slow = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        const response = await fake.fetch(new Request(url, init));
        if (init.method === "POST" && new URL(url).pathname.endsWith("/blob/chunk")) {
          await adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, { ...update, alterationText: "Extern" });
        }
        return response;
      },
    });

    await expect(slow.update(headers, fakeRepoId, fakeObjects.plainPdf, update)).rejects.toBeInstanceOf(
      DmsConflictError,
    );
    expect(fake.state.objects.get(fakeObjects.plainPdf)?.versions.map(({ alterationText }) => alterationText)).toEqual([
      "",
      "Extern",
    ]);
  });

  test("rejects a stale revision regardless of the order of the DMS version list", async () => {
    const headers = session(fakeSessions.writer);
    const update = { fileName: "rechnung.pdf", pdf, properties: {}, expectedVersion: "1_1" };
    await adapter.update(headers, fakeRepoId, fakeObjects.plainPdf, update);

    const unsorted = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        const response = await fake.fetch(new Request(url, init));
        if (!new URL(url).pathname.endsWith("/v")) return response;
        const body = (await response.json()) as { versions: unknown[] };
        return Response.json({ ...body, versions: body.versions.toReversed() });
      },
    });

    await expect(unsorted.update(headers, fakeRepoId, fakeObjects.plainPdf, update)).rejects.toBeInstanceOf(
      DmsConflictError,
    );
    expect(fake.state.objects.get(fakeObjects.plainPdf)?.versions).toHaveLength(2);
  });
});

describe("validation and value lists", () => {
  test("validates one list entry in slot 1 and rejects writes to system properties", async () => {
    const calls: unknown[] = [];
    const recording = createDvelopAdapter({
      baseUrl,
      appPath: "/neoreport",
      fetchImpl: async (url, init) => {
        calls.push(await new Request(url, init).json());
        return new Response(null, { status: 200 });
      },
    });
    const category = {
      id: "RECH",
      uniqueId: "invoice",
      displayName: "Rechnung",
      objectType: 0,
      propertyFields: [
        { id: "42", uniqueId: "cost_center", displayName: "Kostenstelle", isList: true },
        { id: "property_ver_id", uniqueId: "version_id", displayName: "Version", isSystemProperty: true },
      ],
    };
    const headers = session(fakeSessions.writer);
    await recording.validate(headers, fakeRepoId, { category, properties: { "42": ["4711"] } });
    expect(calls).toEqual([
      {
        type: 2,
        objectDefinitionId: "RECH",
        extendedProperties: {},
        multivalueExtendedProperties: { "42": { 1: "4711" } },
      },
    ]);
    await expect(
      recording.validate(headers, fakeRepoId, { category, properties: { property_ver_id: ["1_1"] } }),
    ).rejects.toBeInstanceOf(DmsValidationError);
    expect(calls).toHaveLength(1);
  });

  test("maps required and value list errors of storevalidate and update/validate", async () => {
    const headers = session(fakeSessions.writer);
    const category = findCategory(await adapter.objectDefinitions(headers, fakeRepoId), "RECH")!;

    expect(await fields(adapter.validate(headers, fakeRepoId, { category, properties: { "42": ["4711"] } }))).toEqual([
      { property: "40", message: "Bitte einen Wert angeben." },
    ]);
    expect(
      await fields(adapter.validate(headers, fakeRepoId, { category, properties: { "40": ["RE-1"], "42": ["9999"] } })),
    ).toEqual([{ property: "42", message: "Der Wert ist in der Werteliste nicht enthalten." }]);
    expect(
      await fields(
        adapter.validate(headers, fakeRepoId, {
          category,
          properties: { "40": ["RE-1"], "42": ["4711"] },
          parentId: fakeObjects.folder,
        }),
      ),
    ).toEqual([]);
    expect(
      await fields(
        adapter.validate(headers, fakeRepoId, {
          category,
          properties: { "42": ["4800"] },
          objectId: fakeObjects.plainPdf,
        }),
      ),
    ).toEqual([]);
  });

  test("returns value lists and treats error 254 as no list", async () => {
    const headers = session(fakeSessions.writer);

    expect(await adapter.validValues(headers, fakeRepoId, "42", "RECH")).toEqual(["4711", "4712", "4800"]);
    expect(await adapter.validValues(headers, fakeRepoId, "40", "RECH")).toBeUndefined();
    await expect(adapter.validValues(headers, fakeRepoId, "42", "KORR")).rejects.toBeInstanceOf(DmsNotFoundError);
  });
});

describe("untrusted input", () => {
  test("rejects path injection in ids", async () => {
    const headers = session(fakeSessions.writer);

    await expect(adapter.getObject(headers, fakeRepoId, "../../identityprovider")).rejects.toBeInstanceOf(
      DmsNotFoundError,
    );
    await expect(adapter.getObject(headers, "..", fakeObjects.folder)).rejects.toBeInstanceOf(DmsNotFoundError);
  });

  test("rejects foreign download links and upload locations", async () => {
    const headers = session(fakeSessions.writer);
    fake.state.untrustedLinks = true;

    const [version] = await adapter.versions(headers, fakeRepoId, fakeObjects.plainPdf);
    await expect(adapter.download(headers, version!.mainblobHref!)).rejects.toThrow("Untrusted DMS link");
    await expect(adapter.download(headers, "/identityprovider/scim/users")).rejects.toThrow("Untrusted DMS link");
    const sameOrigin = `${baseUrl}/dms/r/${fakeRepoId}/o2/${fakeObjects.plainPdf}/v/1_1/b/main/c`;
    expect(new TextDecoder().decode(await adapter.download(headers, sameOrigin))).toStartWith("%PDF-1.4");
    await expect(
      adapter.create(headers, fakeRepoId, {
        renderId: "r",
        fileName: "a.pdf",
        pdf,
        categoryId: "RECH",
        properties: {},
      }),
    ).rejects.toThrow("Untrusted DMS link");
  });

  test("an expired session during a DMS call surfaces as DmsSessionExpiredError", async () => {
    await expect(adapter.objectDefinitions(session("expired"), fakeRepoId)).rejects.toBeInstanceOf(
      DmsSessionExpiredError,
    );
    await expect(adapter.objectDefinitions(new Headers(), fakeRepoId)).rejects.toBeInstanceOf(DmsSessionExpiredError);
  });
});

describe("context actions", () => {
  const action = { id: "neoreport.create", context: "DmsObjectDetailsContextAction", uriTemplate: "/neoreport/a" };

  test("replaces an action using the DMS-issued Location and accepts an HTML listing", async () => {
    const headers = session(fakeSessions.admin);
    const location = await adapter.registerExtension(headers, action);
    expect(location).toBe(`${baseUrl}/dms/extensions/dmsapp-custom-neoreport.create`);
    const updated = { ...action, uriTemplate: "/neoreport/b" };
    expect(await adapter.registerExtension(headers, updated, location)).toBe(location);
    expect(fake.state.extensions.get(action.id)).toEqual(updated);
    expect(await adapter.extensions(headers)).toBeUndefined();
  });

  test.each(["https://other.example/dms/extensions/action", "/dms/extensions/%2e%2e%2fother"])(
    "rejects an unsafe DMS extension Location %s",
    async (location) => {
      const badLocation = createDvelopAdapter({
        baseUrl,
        appPath: "/neoreport",
        fetchImpl: () => Promise.resolve(new Response(null, { status: 201, headers: { Location: location } })),
      });
      await expect(badLocation.registerExtension(session(fakeSessions.admin), action)).rejects.toThrow("Untrusted DMS");
    },
  );
});
