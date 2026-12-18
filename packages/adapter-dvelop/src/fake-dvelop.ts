type User = { id: string; displayName: string; email: string; groups: string[] };
type PropertyField = { id: string; uniqueId: string; displayName: string; dataType: number; isList: boolean };
type Category = {
  id: string;
  uniqueId: string;
  displayName: string;
  objectType: 0 | 1;
  propertyFields: PropertyField[];
  required: string[];
};
type Version = { id: string; blob?: Uint8Array<ArrayBuffer>; alterationText: string; creationDate: string };
type DmsObject = { id: string; category: string; properties: Record<string, string[]>; versions: Version[] };
type Extension = { id: string; context: string; uriTemplate: string; [key: string]: unknown };
const customExtensionPrefix = "dmsapp-custom-";

export const fakeRepoId = "6b4c2f1e-0a7d-4c8e-9b51-2d3e4f5a6b7c";
export const fakeGroups = { admin: "grp-tm-admins", writer: "grp-tm-users", reader: "grp-tm-readers" };
export const fakeSessions = {
  admin: "fake-session-admin",
  writer: "fake-session-writer",
  reader: "fake-session-reader",
  outsider: "fake-session-outsider",
  sameEmail: "fake-session-same",
  alternative: "fake-session-alternative",
  separate: "fake-session-separate",
};
export const fakeObjects = { folder: "P000000001", internalFolder: "P000000002", plainPdf: "D000000010" };
export const fakeBindings = [
  {
    bindingId: "rechnung-ausgang",
    title: "Ausgangsrechnung",
    sourceCategories: ["customer_file", "outgoing_invoice"],
    targetCategory: "outgoing_invoice",
    propertyFilters: [{ property: "Aktenzeichen", pattern: "^KD-" }],
    properties: {
      correspondent: "customer_name",
      Kundennummer: "customer_number",
      title: "invoice_number",
      created: "invoice_date",
      Kostenstelle: "cost_center",
    },
  },
  {
    bindingId: "rechnung-kopie",
    title: "Kopie an Schriftverkehr",
    sourceCategories: ["customer_file"],
    targetCategory: "correspondence",
    properties: { correspondent: "customer_name", title: "invoice_number" },
  },
];

const users: Record<string, User> = {
  [fakeSessions.admin]: { id: "u-ada", displayName: "Ada Admin", email: "ada@dvelop.test", groups: [fakeGroups.admin] },
  [fakeSessions.writer]: {
    id: "u-wim",
    displayName: "Wim Writer",
    email: "wim@dvelop.test",
    groups: [fakeGroups.writer],
  },
  [fakeSessions.reader]: {
    id: "u-rita",
    displayName: "Rita Reader",
    email: "rita@dvelop.test",
    groups: [fakeGroups.reader],
  },
  [fakeSessions.sameEmail]: {
    id: "sso-alice",
    displayName: "Alice Example",
    email: "ALICE@neoreport.local",
    groups: [],
  },
  [fakeSessions.alternative]: { id: "dms-alice", displayName: "Alice Example", email: "alice@dvelop.test", groups: [] },
  [fakeSessions.separate]: {
    id: "local-alice",
    displayName: "Alice Archiv",
    email: "alice@neoreport.local",
    groups: [],
  },
  [fakeSessions.outsider]: { id: "u-otto", displayName: "Otto Outsider", email: "otto@dvelop.test", groups: [] },
};

const field = (id: string, uniqueId: string, displayName: string, dataType = 0): PropertyField => ({
  id,
  uniqueId,
  displayName,
  dataType,
  isList: false,
});
const fileNumber = field("381", "file_number", "Aktenzeichen");
const customer = field("31", "customer_name", "Kunde");
const customerNumber = field("32", "customer_number", "Kundennummer");
const invoiceNumber = field("40", "invoice_number", "Rechnungsnummer");
const invoiceDate = field("41", "invoice_date", "Rechnungsdatum", 4);
const costCenter = field("42", "cost_center", "Kostenstelle");

const categories: Category[] = [
  {
    id: "AKTE",
    uniqueId: "customer_file",
    displayName: "Kundenakte",
    objectType: 1,
    propertyFields: [fileNumber, customer, customerNumber],
    required: [],
  },
  {
    id: "RECH",
    uniqueId: "outgoing_invoice",
    displayName: "Ausgangsrechnung",
    objectType: 0,
    propertyFields: [fileNumber, customer, customerNumber, invoiceNumber, invoiceDate, costCenter],
    required: [invoiceNumber.id, costCenter.id],
  },
  {
    id: "KORR",
    uniqueId: "correspondence",
    displayName: "Schriftverkehr",
    objectType: 0,
    propertyFields: [fileNumber, customer, invoiceNumber],
    required: [],
  },
];
const objectDefinitions = categories.map(({ id, uniqueId, displayName, objectType, propertyFields }) => ({
  id,
  uniqueId,
  displayName,
  objectType,
  propertyFields,
  writeAccess: true,
}));
const valueLists: Record<string, string[]> = { [costCenter.id]: ["4711", "4712", "4800"] };

// WHY: smallest PDF without NeoReport envelope, the legacy case of a re-edit
const plainPdf = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

function seed() {
  const created = "2026-12-01T09:00:00.000+01:00";
  const objects = new Map<string, DmsObject>([
    [
      fakeObjects.folder,
      {
        id: fakeObjects.folder,
        category: "AKTE",
        properties: { "381": ["KD-2026-0042"], "31": ["Hofmann Bau GmbH"], "32": ["K-10233"] },
        versions: [{ id: "1_1", alterationText: "", creationDate: created }],
      },
    ],
    [
      fakeObjects.internalFolder,
      {
        id: fakeObjects.internalFolder,
        category: "AKTE",
        properties: { "381": ["INT-2026-0007"], "31": ["Interne Verwaltung"] },
        versions: [{ id: "1_1", alterationText: "", creationDate: created }],
      },
    ],
    [
      fakeObjects.plainPdf,
      {
        id: fakeObjects.plainPdf,
        category: "RECH",
        properties: { "381": ["KD-2026-0042"], "40": ["RE-ALT-1"], "42": ["4711"] },
        versions: [{ id: "1_1", blob: plainPdf, alterationText: "", creationDate: created }],
      },
    ],
  ]);
  return {
    objects,
    chunks: new Map<string, Uint8Array<ArrayBuffer>>(),
    children: new Map<string, Set<string>>([[fakeObjects.folder, new Set()]]),
    uniqueTags: new Map<string, string>(),
    extensions: new Map<string, Extension>(),
    repositoryIds: new Set([fakeRepoId]),
    failExtensionDelete: false,
    failLinks: false,
    failWriteAfterSave: false,
    expireVersionRead: false,
    ignoreCostCenter: false,
    slowWrite: false,
    untrustedLinks: false,
    nextId: 100,
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

function user(request: Request): User | undefined {
  const bearer = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)AuthSessionId=([^;]+)/)?.[1];
  const token = bearer ?? (cookie && decodeURIComponent(cookie));
  return token ? users[token] : undefined;
}

function sourceProperties(object: DmsObject) {
  return Object.entries(object.properties).map(([key, values]) =>
    values.length === 1
      ? { key, value: values[0] }
      : {
          key,
          value: values[0],
          values: Object.fromEntries(values.map((value, index) => [String(index + 1), value])),
        },
  );
}

function validationError(categoryId: string, properties: Record<string, unknown>) {
  const category = categories.find(({ id }) => id === categoryId);
  if (!category) return { message: `Unknown category ${categoryId}` };
  const value = (id: string) => {
    const raw = properties[id];
    return typeof raw === "string" ? raw : undefined;
  };
  const missing = category.required.find((id) => !value(id)?.trim());
  if (missing) return { message: "Bitte einen Wert angeben.", propertyFieldId: missing };
  const invalid = Object.keys(valueLists).find((id) => value(id) && !valueLists[id]!.includes(value(id)!));
  if (invalid) return { message: "Der Wert ist in der Werteliste nicht enthalten.", propertyFieldId: invalid };
  return undefined;
}

function storeProperties(body: { sourceProperties?: { properties?: { key: string; values: string[] }[] } }) {
  return Object.fromEntries((body.sourceProperties?.properties ?? []).map(({ key, values }) => [key, values]));
}

export function createFakeDvelop() {
  let state = seed();

  function blobHref(object: DmsObject, version: Version) {
    if (state.untrustedLinks) return "https://attacker.example/steal.pdf";
    return `/dms/r/${fakeRepoId}/o2/${object.id}/v/${version.id}/b/main/c`;
  }

  function link(parentId: string, objectIds: string[]) {
    const children = state.children.get(parentId);
    if (!children) return json({ reason: "Parent not found" }, 404);
    const errors = objectIds.flatMap((dmsObjectId) => {
      if (state.failLinks) {
        return [{ dmsObjectId, errorPageModel: { reason: "Keine Berechtigung zum Verknüpfen.", severity: 2 } }];
      }
      if (children.has(dmsObjectId)) {
        return [
          {
            dmsObjectId,
            errorPageModel: {
              reason: "These documents are already linked to each other! [0000071] ",
              severity: 1,
              errorCode: 71,
            },
          },
        ];
      }
      children.add(dmsObjectId);
      return [];
    });
    return errors.length > 0
      ? json({ requestId: crypto.randomUUID(), linkDocumentErrorPageModels: errors }, 207)
      : new Response(null, { status: 200 });
  }

  async function dms(request: Request, path: string[]): Promise<Response> {
    const method = request.method;
    if (path[0] === "extensions") {
      if (method === "GET") {
        return request.headers.get("Accept")?.includes("text/html")
          ? new Response("<h1>d.velop Extensions</h1>", { headers: { "Content-Type": "text/html" } })
          : new Response(null, { status: 406 });
      }
      if (method === "POST") {
        const extension = (await request.json()) as Extension;
        if (state.extensions.has(extension.id)) return json({ reason: "Extension already exists" }, 409);
        state.extensions.set(extension.id, extension);
        return new Response(null, {
          status: 201,
          headers: { Location: `/dms/extensions/${customExtensionPrefix}${extension.id}` },
        });
      }
      if (method === "DELETE" && path[1]?.startsWith(customExtensionPrefix)) {
        if (state.failExtensionDelete) return json({ reason: "Extension cannot be deleted" }, 403);
        return new Response(null, {
          status: state.extensions.delete(path[1].slice(customExtensionPrefix.length)) ? 200 : 404,
        });
      }
    }
    if (path[0] !== "r") return json({ reason: "Not found" }, 404);
    if (path.length === 1) {
      return json({ repositories: [...state.repositoryIds].map((id) => ({ id, name: "Kundenarchiv" })) });
    }
    const [, repoId = "", resource, id, sub, versionId] = path;
    if (!state.repositoryIds.has(repoId)) return json({ reason: "Unknown repository" }, 404);
    const repo = `/dms/r/${repoId}`;

    if (resource === undefined) return json({ id: repoId, name: "Kundenarchiv", available: true });
    if (resource === "source") {
      return json({
        id: `${repo}/source`,
        displayName: "Default Source",
        categories: categories.map(({ id: key, displayName }) => ({ key, displayName })),
        properties: [
          ...new Map(
            categories.flatMap(({ propertyFields }) =>
              propertyFields.map((property) => [
                property.id,
                {
                  key: property.id,
                  displayName: property.displayName,
                  type: property.dataType === 4 ? "Date" : "String",
                },
              ]),
            ),
          ).values(),
        ],
      });
    }
    if (resource === "objdef") {
      return json({
        objectDefinitions,
        count: categories.length,
      });
    }
    if (resource === "blob" && id === "chunk" && method === "POST") {
      const chunkId = `${crypto.randomUUID()}_temp_master_file`;
      state.chunks.set(chunkId, new Uint8Array(await request.arrayBuffer()));
      const location = state.untrustedLinks ? `//attacker.example/${chunkId}` : `${repo}/blob/chunk/${chunkId}`;
      return new Response(null, { status: 201, headers: { Location: location } });
    }
    if (resource === "storevalidate" && method === "POST") {
      const body = (await request.json()) as {
        objectDefinitionId: string;
        extendedProperties?: Record<string, unknown>;
      };
      const error = validationError(body.objectDefinitionId, body.extendedProperties ?? {});
      return error ? json(error, 400) : json({ objectDefinitionId: body.objectDefinitionId });
    }
    if (resource === "validvalues" && id === "p" && method === "POST") {
      const body = (await request.json()) as { objectDefinitionId: string };
      const category = categories.find(({ id: categoryId }) => categoryId === body.objectDefinitionId);
      const property = category?.propertyFields.find((entry) => entry.id === sub || entry.uniqueId === sub);
      if (!property) return json({ reason: `Property with Id '${sub}' cannot be found.`, severity: 1 }, 400);
      const values = valueLists[property.id];
      if (!values) {
        return json(
          {
            reason: "Hint",
            hint: "",
            details: "There is no property for this document type to have predefined values.\r\n[0000254]\r\n",
            severity: 1,
            errorCode: 254,
          },
          400,
        );
      }
      return json({ values: values.map((value) => ({ value })) });
    }
    if (resource === "o2" && id && sub === "update" && versionId === "validate" && method === "POST") {
      const object = state.objects.get(id);
      if (!object) return json({ reason: "Not found" }, 404);
      const body = (await request.json()) as {
        objectDefinitionId: string;
        extendedProperties?: Record<string, unknown>;
      };
      const merged = Object.fromEntries(Object.entries(object.properties).map(([key, [value]]) => [key, value]));
      const error = validationError(body.objectDefinitionId, { ...merged, ...body.extendedProperties });
      return error ? json(error, 400) : json({ id, objectDefinitionId: body.objectDefinitionId });
    }
    if (resource === "o2" && id && sub === "v" && path[6] === "b") {
      const version = state.objects.get(id)?.versions.find((entry) => entry.id === versionId);
      if (!version?.blob) return json({ reason: "Not found" }, 404);
      return new Response(version.blob, { headers: { "Content-Type": "application/pdf" } });
    }
    if (resource !== "o2m") return json({ reason: "Not found" }, 404);

    if (id === undefined && method === "POST") {
      const body = (await request.json()) as {
        filename: string;
        sourceId: string;
        sourceCategory: string;
        contentLocationUri: string;
        parentId?: string;
        sourceProperties?: { properties?: { key: string; values: string[] }[]; uniqueTag?: string };
      };
      if (body.sourceId !== `${repo}/source`) return json({ reason: "Unknown source" }, 400);
      const tag = body.sourceProperties?.uniqueTag;
      const duplicate = tag && state.uniqueTags.get(tag);
      if (duplicate) return new Response(null, { status: 201, headers: { Location: `${repo}/o2m/${duplicate}` } });
      const blob = state.chunks.get(body.contentLocationUri.split("/").at(-1) ?? "");
      if (!blob) return json({ reason: "Unknown contentLocationUri" }, 400);
      if (!categories.some(({ id: categoryId }) => categoryId === body.sourceCategory)) {
        return json({ reason: "Unknown source category" }, 400);
      }
      const objectId = `D${String(state.nextId++).padStart(9, "0")}`;
      state.objects.set(objectId, {
        id: objectId,
        category: body.sourceCategory,
        properties: storeProperties(body),
        versions: [{ id: "1_1", blob, alterationText: "", creationDate: new Date().toISOString() }],
      });
      if (tag) state.uniqueTags.set(tag, objectId);
      if (body.parentId) link(body.parentId, [objectId]);
      if (state.slowWrite) await Bun.sleep(11_000);
      if (state.failWriteAfterSave) return json({ reason: "Gateway timeout" }, 504);
      const location = `${repo}/o2m/${objectId}?sourceId=${repo}/source`;
      if (state.ignoreCostCenter) {
        delete state.objects.get(objectId)!.properties[costCenter.id];
        return json(
          {
            responseDetails: [
              {
                code: "DmsApp-Mapping-IgnoredNotModifiableDestinationProperty",
                title: "Kostenstelle ignoriert",
                data: { sourceItemId: costCenter.id },
              },
            ],
          },
          201,
          { Location: location },
        );
      }
      return new Response(null, {
        status: 201,
        headers: { Location: location },
      });
    }

    const object = id ? state.objects.get(id) : undefined;
    if (!object) return json({ reason: "Not found" }, 404);
    if (sub === "children" && method === "POST") {
      return link(object.id, ((await request.json()) as { dmsObjectIds: string[] }).dmsObjectIds);
    }
    if (sub === "v" && method === "GET") {
      if (state.expireVersionRead) return json({ reason: "Session expired" }, 401);
      const versions = object.versions.toReversed().map((version) => ({
        _links: {
          self: { href: `${repo}/o2m/${object.id}/v/${version.id}` },
          ...(version.blob && { mainblobcontent: { href: blobHref(object, version) } }),
        },
        id: version.id,
        alterationText: version.alterationText,
        creationDate: version.creationDate,
        mimeType: "application/pdf",
        state: "Released",
      }));
      if (versionId === undefined) return json({ _links: { self: { href: `${repo}/o2m/${object.id}/v/` } }, versions });
      const version = versions.find((entry) => entry.id === versionId);
      return version ? json(version) : json({ reason: "Not found" }, 404);
    }
    if (sub !== undefined) return json({ reason: "Not found" }, 404);
    if (method === "GET") {
      if (new URL(request.url).searchParams.get("sourceid") !== `${repo}/source`) {
        return json({ _links: { self: { href: `${repo}/o2m/${object.id}` } }, id: object.id });
      }
      const current = object.versions.at(-1)!;
      return json({
        _links: {
          self: { href: `${repo}/o2m/${object.id}` },
          versions: { href: `${repo}/o2m/${object.id}/v/` },
          ...(current.blob && { mainblobcontent: { href: blobHref(object, current) } }),
        },
        id: object.id,
        sourceProperties: [
          ...sourceProperties(object),
          ...(current.blob ? [] : [{ key: "property_filemimetype", value: "application/vnd.dvelop.folder" }]),
        ],
        sourceCategories: [object.category],
      });
    }
    if (method === "PUT") {
      const body = (await request.json()) as {
        contentLocationUri: string;
        alterationText?: string;
        sourceProperties?: { properties?: { key: string; values: string[] }[] };
      };
      const blob = state.chunks.get(body.contentLocationUri.split("/").at(-1) ?? "");
      if (!blob) return json({ reason: "Unknown contentLocationUri" }, 400);
      const [major] = object.versions.at(-1)!.id.split("_").map(Number);
      object.properties = { ...object.properties, ...storeProperties(body) };
      object.versions.push({
        id: `${major! + 1}_${object.versions.length + 1}`,
        blob,
        alterationText: body.alterationText ?? "",
        creationDate: new Date().toISOString(),
      });
      return new Response(null, { status: 200 });
    }
    return json({ reason: "Not found" }, 404);
  }

  async function control(request: Request, path: string[]): Promise<Response> {
    if (path[0] === "reset") state = seed();
    else if (path[0] === "fail-links") state.failLinks = ((await request.json()) as { enabled: boolean }).enabled;
    else if (path[0] === "slow-write") state.slowWrite = ((await request.json()) as { enabled: boolean }).enabled;
    else if (path[0] === "untrusted-links") {
      state.untrustedLinks = ((await request.json()) as { enabled: boolean }).enabled;
    } else if (path[0] === "objects" && path[1] && path[2] === "versions") {
      const object = state.objects.get(path[1]);
      const current = object?.versions.at(-1);
      if (!object || !current) return json({ reason: "Not found" }, 404);
      object.versions.push({ ...current, id: `${current.id}-concurrent`, alterationText: "Parallel bearbeitet" });
    }
    return json({
      objects: [...state.objects.values()].map(({ id, category, properties, versions }) => ({
        id,
        category,
        properties,
        versions: versions.map(({ id: versionId, alterationText }) => ({ id: versionId, alterationText })),
      })),
      children: Object.fromEntries([...state.children].map(([parent, ids]) => [parent, [...ids]])),
      extensions: [...state.extensions.keys()],
    });
  }

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [app, ...path] = url.pathname.split("/").slice(1).map(decodeURIComponent);
    if (app === "_fake") return control(request, path);
    if (app === "identityprovider" && path[0] === "login") {
      return new Response("<h1>d.velop Anmeldung</h1>", { headers: { "Content-Type": "text/html" } });
    }
    const current = user(request);
    if (!current) return new Response(null, { status: 401 });
    if (app === "identityprovider" && path[0] === "validate") {
      return json(
        {
          id: current.id,
          userName: current.email.split("@")[0],
          displayName: current.displayName,
          emails: [{ value: current.email }],
          groups: current.groups.map((value) => ({ value })),
        },
        200,
        { "Cache-Control": "max-age=60" },
      );
    }
    if (app === "dms") return dms(request, path);
    return json({ reason: "Not found" }, 404);
  }

  return {
    fetch,
    get state() {
      return state;
    },
  };
}

if (import.meta.main) {
  const fake = createFakeDvelop();
  const appPath = process.env.FAKE_DVELOP_APP_PATH;
  const appUrl = process.env.FAKE_DVELOP_APP_URL;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.FAKE_DVELOP_PORT ?? 3102),
    idleTimeout: 45,
    fetch: (request) => {
      const url = new URL(request.url);
      if (!appPath || !appUrl || (url.pathname !== appPath && !url.pathname.startsWith(`${appPath}/`))) {
        return fake.fetch(request);
      }
      return fetch(`${appUrl}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        redirect: "manual",
      });
    },
  });
  console.log(`Fake d.velop listening on ${server.url}`);
}
