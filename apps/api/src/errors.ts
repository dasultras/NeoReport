import { z } from "@hono/zod-openapi";

export const errorSchema = z.object({ error: z.string() });

export const invalidPayloadSchema = errorSchema.extend({
  details: z.array(z.object({ property: z.string().optional(), message: z.string().optional() })),
});

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
