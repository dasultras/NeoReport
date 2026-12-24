import type { Db, PgBoss } from "pg-boss";
import { Connection } from "rabbitmq-client";

const queue = "render-events";
const exchange = "neoreport.events";

export type RenderEvent = {
  batchId: string;
  renderId: string;
  templateRepoId: string;
  templateId: string;
  status: "succeeded" | "failed";
  fileName: string;
};
export type PublishRenderEvent = (event: RenderEvent, db: Db) => Promise<unknown>;

export async function startRenderEvents(boss: PgBoss, url: string): Promise<PublishRenderEvent> {
  const rabbitmq = new Connection({ url, connectionName: "NeoReport" });
  rabbitmq.on("error", console.error);
  const publisher = rabbitmq.createPublisher({
    confirm: true,
    exchanges: [{ exchange, type: "topic", durable: true }],
  });
  // WHY: events outlast any broker outage, so the outbox never gives up on them
  await boss.createQueue(queue, { retryLimit: 2_147_483_647, retryDelay: 10 });
  await boss.work<RenderEvent>(queue, { batchSize: 100 }, async (jobs) => {
    await Promise.all(
      jobs.map(({ id, data }) =>
        publisher.send(
          { exchange, routingKey: `render.${data.status}`, durable: true, messageId: id, correlationId: data.batchId },
          data,
        ),
      ),
    );
  });
  // WHY: the event may wait for the broker, so the time belongs to the status change and not to the delivery
  return (event, db) => boss.send(queue, { ...event, occurredAt: new Date().toISOString() }, { db });
}
