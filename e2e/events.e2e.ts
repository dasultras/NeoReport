import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { extractEnvelope } from "../packages/shared/src/envelope";
import { createBatchKey, neoreport, startCamel } from "./camel";
import { invoice } from "./fixtures";

const queues = "http://127.0.0.1:15672/api/queues/%2F/neoreport.";
const publish = "http://127.0.0.1:15672/api/exchanges/%2F/neoreport.events/publish";
const guest = { authorization: "Basic " + btoa("guest:guest") };

test("buffers render events for offline subscribers and delivers the PDF once they return", async ({
  context,
  request,
}) => {
  test.setTimeout(300_000);
  const { secret } = await createBatchKey(context);
  const headers = { "x-api-key": secret };
  const camel = await startCamel("events.camel.yaml", secret, neoreport, ["outbox"]);
  const outbox = join(camel.data, "outbox");
  const messages = async (
    queue: string,
  ): Promise<
    {
      routing_key: string;
      payload: string;
      properties: { correlation_id?: string; delivery_mode?: number; headers?: { route?: string } };
    }[]
  > => {
    const response = await request.post(`${queues}${queue}/get`, {
      headers: guest,
      data: { count: 1000, ackmode: "ack_requeue_true", encoding: "auto" },
    });
    return response.json();
  };
  const buffered = async (queue: string, batchId: string) =>
    (await messages(queue))
      .filter(({ properties }) => properties.correlation_id === batchId)
      .map(({ routing_key, payload }) => [routing_key, JSON.parse(payload)]);

  try {
    // The first start pulls the image and downloads the Camel components
    await expect
      .poll(
        () =>
          Promise.all(
            ["ablage", "monitoring"].map(
              async (queue) => (await (await request.get(queues + queue, { headers: guest })).json()).consumers,
            ),
          ),
        { timeout: 240_000 },
      )
      .toEqual([1, 1]);
    await camel.stop();

    // First in both queues, so any of them could block the events behind it
    const notUuids = JSON.stringify({ batchId: "-".repeat(36), renderId: "-".repeat(36) });
    const broken = ["kaputt", "{}", "[]", '"x"', "null", notUuids];
    const others = (await messages("invalid")).length;
    await Promise.all(
      broken.map(async (payload) => {
        const data = { routing_key: "render.succeeded", properties: {}, payload, payload_encoding: "string" };
        expect(await (await request.post(publish, { headers: guest, data })).json()).toEqual({ routed: true });
      }),
    );

    const batch = { templateRepoId: "demo", templateId: "rechnung" };
    // Valid against the schema, but beyond the decimal range of Typst
    const unprintable = { ...invoice, positionen: [{ ...invoice.positionen[0], menge: 1e30 }] };
    const created = await request.post(neoreport + "/api/v1/batches", {
      headers,
      data: {
        ...batch,
        items: [
          { fileName: "gut.pdf", payload: invoice },
          { fileName: "defekt.pdf", payload: unprintable },
        ],
      },
    });
    expect(created.status()).toBe(202);
    const { batchId, items } = await created.json();
    const occurredAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    const succeeded = [
      "render.succeeded",
      { ...batch, batchId, renderId: items[0].id, status: "succeeded", fileName: "gut.pdf", occurredAt },
    ];
    const failed = [
      "render.failed",
      { ...batch, batchId, renderId: items[1].id, status: "failed", fileName: "defekt.pdf", occurredAt },
    ];
    const foreign = await context.request.post(neoreport + "/api/v1/batches", {
      data: { ...batch, items: [{ payload: invoice }] },
    });
    expect(foreign.status()).toBe(202);
    const other = await foreign.json();

    await expect.poll(() => buffered("monitoring", batchId), { timeout: 60_000 }).toEqual([succeeded, failed]);
    expect(await buffered("ablage", batchId)).toEqual([succeeded]);
    await expect.poll(() => buffered("ablage", other.batchId), { timeout: 30_000 }).toHaveLength(1);

    camel.restart();
    const fileName = `${items[0].id}-gut.pdf`;
    await expect.poll(camel.log, { timeout: 60_000 }).toContain(`renderId=${items[0].id} result=stored`);
    const envelope = await extractEnvelope(await readFile(join(outbox, fileName)));
    expect(envelope?.payload).toMatchObject({ rechnung: { nummer: invoice.rechnung.nummer } });
    await expect
      .poll(camel.log)
      .toContain(`batchId=${batchId} renderId=${items[1].id} templateId=rechnung status=failed`);
    await expect.poll(camel.log).toContain(`renderId=${other.items[0].id} result=skipped`);
    expect(await readdir(outbox)).toEqual([fileName]);
    const invalid = (await messages("invalid"))
      .slice(others)
      .map(({ payload, properties }) => [payload, properties.headers?.route, properties.delivery_mode]);
    expect(invalid).toHaveLength(2 * broken.length);
    expect(invalid).toEqual(
      expect.arrayContaining(
        broken.flatMap((payload) => [
          [payload, "ablage", 2],
          [payload, "monitoring", 2],
        ]),
      ),
    );
    // The queue may hold messages a developer still wants to look at
    if (others === 0) await request.delete(queues + "invalid/contents", { headers: guest });
    expect(camel.log()).not.toContain("kaputt");
  } finally {
    await camel.remove();
  }
});
