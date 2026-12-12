import { open, unlink } from "node:fs/promises";

const api = "/xential/modpages/next.oas/api/";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const designFields = [
  "id",
  "runtimeId",
  "name",
  "type",
  "childDesignRuntimeIds",
  "selectiontype",
  "widget",
  "inputrequired",
  "visibility",
  "mask",
  "multiplicity",
  "valuesource",
];

type Screen = {
  enabled: boolean;
  instanceId: string;
  treeRuntimeUuid: string;
  treeDesignUuid: string;
};

async function post(origin: URL, path: string, operation: string, init: RequestInit): Promise<Response> {
  const response = await fetch(new URL(path, origin), {
    ...init,
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(25000),
  }).catch(() => {
    throw new Error(`Xential request failed at ${operation}`);
  });
  if (!response.ok) throw new Error(`Xential returned HTTP ${response.status} at ${operation}`);
  return response;
}

async function readJson<T>(response: Response, operation: string): Promise<T> {
  return response.json().catch(() => {
    throw new Error(`Xential returned invalid JSON at ${operation}`);
  }) as Promise<T>;
}

async function captureWizard(origin: URL, user: string, password: string, templateId: string) {
  const login = await readJson<{ user?: { userName?: string }; XSessionID?: string; XSessionId?: string }>(
    await post(origin, api + "auth/whoami", "sign-in", {
      headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` },
    }),
    "sign-in",
  );
  const sessionId = login?.XSessionID ?? login?.XSessionId;
  if (
    typeof sessionId !== "string" ||
    !uuid.test(sessionId) ||
    typeof login?.user?.userName !== "string" ||
    login.user.userName.toLowerCase() !== user.toLowerCase()
  ) {
    throw new Error("Xential did not authenticate the configured user");
  }

  const headers = { XSessionID: sessionId };
  const form = new FormData();
  form.append("options", JSON.stringify({ selectionOption: { templateUuid: templateId } }));
  form.append("ticketData", new Blob(["<data/>"], { type: "application/xml" }), "ticket.xml");
  const ticket = await readJson<{ ticketUuid?: string }>(
    await post(origin, api + "createTicket", "create ticket", { headers, body: form }),
    "create ticket",
  );
  if (typeof ticket?.ticketUuid !== "string" || !uuid.test(ticket.ticketUuid)) {
    throw new Error("Xential did not issue a ticket");
  }
  const query = new URLSearchParams({ ticketUuid: ticket.ticketUuid });
  const document = await readJson<{ documentUuid?: string }>(
    await post(origin, `${api}document/startDocument?${query}`, "start test document", { headers }),
    "start test document",
  );
  const applicationUuid = document?.documentUuid;
  if (typeof applicationUuid !== "string" || !uuid.test(applicationUuid)) {
    throw new Error("Xential did not issue a document UUID");
  }

  const rpc = (method: string, parameters: Record<string, string> = {}) =>
    post(origin, "/nextBASE/api/global/http", method, {
      headers: { Cookie: `XSessionID=${sessionId}` },
      body: new URLSearchParams({ method, format: "json", state: "produktiv", applicationUuid, ...parameters }),
    });

  try {
    const selection = await readJson<{ selectionItems?: { objectUuid?: string }[] }>(
      await rpc("documents.getSelection"),
      "documents.getSelection",
    );
    const selected = selection?.selectionItems;
    if (!Array.isArray(selected) || selected.length !== 1 || selected[0]?.objectUuid?.toLowerCase() !== templateId) {
      throw new Error("Xential selected a different template");
    }
    const inventory = await readJson<{ screens?: Screen[] }>(
      await rpc("documents.getScreenInfo"),
      "documents.getScreenInfo",
    );
    if (!Array.isArray(inventory?.screens) || !inventory.screens.length) {
      throw new Error("Xential returned no wizard screens");
    }

    const screens = [];
    // The wizard loads each page through its own runtime context.
    /* eslint-disable no-await-in-loop */
    for (const screen of inventory.screens) {
      if (
        typeof screen?.enabled !== "boolean" ||
        typeof screen.instanceId !== "string" ||
        typeof screen.treeRuntimeUuid !== "string" ||
        typeof screen.treeDesignUuid !== "string"
      ) {
        throw new Error("Xential returned an invalid wizard screen");
      }
      const { designs } = await readJson<{ designs?: Record<string, unknown>[] }>(
        await rpc("documents.getInformationRuntimes", {
          parentInstanceId: screen.instanceId,
          treeRuntimeUuid: screen.treeRuntimeUuid,
          treeDesignUuid: screen.treeDesignUuid,
          includeChildren: "true",
        }),
        "documents.getInformationRuntimes",
      );
      if (!Array.isArray(designs) || !designs.length) throw new Error("Xential returned no wizard designs");

      screens.push({
        enabled: screen.enabled,
        elements: designs.map((design) =>
          Object.fromEntries(designFields.filter((key) => Object.hasOwn(design, key)).map((key) => [key, design[key]])),
        ),
      });
    }
    /* eslint-enable no-await-in-loop */
    return { templateId, screens };
  } finally {
    await rpc("applications.closeApplication").catch(() => {
      console.warn("Could not close the temporary Xential document");
    });
  }
}

async function main() {
  const [, , templateId, output, extra] = process.argv;
  if (!templateId || !uuid.test(templateId) || !output || extra !== undefined) {
    throw new Error("Usage: bun scripts/xential/capture-wizard.ts <template-uuid> <capture.json>");
  }
  const { XENTIAL_URL, XENTIAL_USER, XENTIAL_PASS } = process.env;
  const origin = XENTIAL_URL ? URL.parse(XENTIAL_URL) : null;
  if (!origin || origin.protocol !== "https:" || origin.username || origin.password || !XENTIAL_USER || !XENTIAL_PASS) {
    throw new Error("Set XENTIAL_URL, XENTIAL_USER and XENTIAL_PASS for the Xential test environment");
  }
  if (await Bun.file(output).exists()) throw new Error("Capture already exists");

  const capture = await captureWizard(origin, XENTIAL_USER, XENTIAL_PASS, templateId.toLowerCase());
  const file = await open(output, "wx");
  try {
    await file.writeFile(JSON.stringify(capture, null, 2) + "\n");
  } catch (error) {
    await file.close();
    await unlink(output);
    throw error;
  }
  await file.close();
  console.log(`Captured ${capture.screens.length} wizard screens`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
