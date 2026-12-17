import { defaultFormStateBehavior, isRecord, migratePayload } from "@neoreport/shared/migrate";
import { createSchemaUtils } from "@rjsf/utils";
import type { Template, TemplateRepo } from "./templates";

export function versionPayload(repo: TemplateRepo, template: Template, payload: unknown): Record<string, unknown> {
  const schemaUtils = createSchemaUtils(repo.validator, template.schema, defaultFormStateBehavior);
  const migrated = migratePayload(schemaUtils, template.schema, payload).payload;
  const filled = schemaUtils.getDefaultFormState(template.schema, migrated);
  return isRecord(filled) ? filled : {};
}

export function hashOperation(operation: Record<string, unknown>): string {
  const canonical = JSON.stringify(operation, (_key, value: unknown) =>
    isRecord(value)
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
  return new Bun.CryptoHasher("sha256").update(canonical).digest("hex");
}
