import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const httpUrlSchema = z.url({ protocol: /^https?$/ });

const groupsSchema = z
  .string()
  .optional()
  .transform((groups) => groups?.split(",").flatMap((group) => group.trim() || []) ?? []);

const dmsSchema = z.union([
  z.object({ DMS_ADAPTER: z.undefined().optional() }),
  z.object({ DMS_ADAPTER: z.literal("alfresco"), ALFRESCO_URL: httpUrlSchema, ALFRESCO_APP_URL: httpUrlSchema }),
  z.object({ DMS_ADAPTER: z.literal("paperless"), PAPERLESS_URL: httpUrlSchema, PAPERLESS_TOKEN: z.string().min(1) }),
  z.object({
    DMS_ADAPTER: z.literal("dvelop"),
    DVELOP_BASE_URL: httpUrlSchema,
    DVELOP_APP_PATH: z
      .string()
      .regex(/^\/(?!\.{1,2}$)[\w.~-]+$/)
      .default("/neoreport"),
    DVELOP_ADMIN_GROUPS: groupsSchema,
    DVELOP_USER_GROUPS: groupsSchema,
    DVELOP_READER_GROUPS: groupsSchema,
  }),
]);

const envSchema = z
  .object({
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .url({ protocol: /^postgres(ql)?$/ })
      .default("postgres://neoreport:neoreport@127.0.0.1:5432/neoreport"),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    BETTER_AUTH_URL: httpUrlSchema.default("http://localhost:5173"),
    OIDC_ISSUER: httpUrlSchema.default("http://127.0.0.1:9090/dev-oidc"),
    OIDC_DISCOVERY_URL: httpUrlSchema.optional(),
    OIDC_CLIENT_ID: z.string().min(1).default("neoreport-dev"),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    GIT_REPO_URL: z.string().min(1).default("https://github.com/dasultras/NeoReport-Vorlagen.git"),
    GIT_BRANCH: z.string().min(1).default("main"),
    GIT_SSH_KEY_FILE: z.string().min(1).optional(),
    GIT_SSH_KNOWN_HOSTS_FILE: z.string().min(1).optional(),
    GIT_WEBHOOK_SECRET: z.string().min(16).optional(),
    GIT_MCP_PUSH_URL: z.string().min(1).optional(),
    PDF_STORAGE_DIR: z.string().min(1).default(join(tmpdir(), "neoreport-pdfs")),
    PDF_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
    PDF_MAX_MIB: z.coerce.number().int().min(1).default(1024),
    AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  })
  .and(dmsSchema)
  .transform((env) => ({
    ...env,
    OIDC_DISCOVERY_URL:
      env.OIDC_DISCOVERY_URL ?? `${env.OIDC_ISSUER.replace(/\/+$/, "")}/.well-known/openid-configuration`,
  }));

export type Environment = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Environment {
  return envSchema.parse(source);
}
