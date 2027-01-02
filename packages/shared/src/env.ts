import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const httpUrlSchema = z.url({ protocol: /^https?$/ });

export const templateSourceSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  name: z.string().trim().min(1).max(120),
  url: z
    .string()
    .min(1)
    .refine((value) => !value.startsWith("-") && !/\p{Cc}/u.test(value)),
  branch: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/)
    .refine(
      (branch) => !branch.startsWith("mcp/") && !branch.startsWith("neoreport/reviews/") && !branch.includes(".."),
    )
    .default("main"),
  sshKeyFile: z.string().min(1).optional(),
  knownHostsFile: z.string().min(1).optional(),
  webhookSecret: z.string().min(16).optional(),
  pushUrl: z
    .string()
    .min(1)
    .refine((value) => !value.startsWith("-"))
    .optional(),
});
export type TemplateSource = z.infer<typeof templateSourceSchema>;

const repositories = z
  .string()
  .default("[]")
  .transform((raw, ctx): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      ctx.addIssue({ code: "custom", message: "Expected a JSON array of template repositories" });
      return z.NEVER;
    }
  })
  .pipe(
    z
      .array(templateSourceSchema)
      .refine(
        (sources) => new Set(sources.map((source) => source.id)).size === sources.length,
        "Duplicate template repository ID",
      ),
  );

const dmsSchema = z.discriminatedUnion(
  "DMS_ADAPTER",
  [
    z.object({ DMS_ADAPTER: z.undefined().optional() }),
    z.object({ DMS_ADAPTER: z.literal("alfresco"), ALFRESCO_URL: httpUrlSchema, ALFRESCO_APP_URL: httpUrlSchema }),
    z.object({ DMS_ADAPTER: z.literal("paperless"), PAPERLESS_URL: httpUrlSchema, PAPERLESS_TOKEN: z.string().min(1) }),
    z.object({
      DMS_ADAPTER: z.literal("dvelop"),
      DVELOP_BASE_URL: httpUrlSchema,
      DVELOP_REQUIRE_OIDC: z
        .enum(["true", "false"])
        .transform((value) => value === "true")
        .optional(),
      DVELOP_APP_PATH: z
        .string()
        .regex(/^\/(?!\.{1,2}$)[\w.~-]+$/)
        .default("/neoreport"),
    }),
  ],
  { error: "expected alfresco, paperless or dvelop" },
);

export function oidcDiscoveryUrl(issuer: string) {
  return issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
}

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
    BOOTSTRAP_ADMIN_SUBJECT: z.string().min(1).optional(),
    OIDC_NEXT_ISSUER: httpUrlSchema.optional(),
    OIDC_NEXT_CLIENT_ID: z.string().min(1).optional(),
    OIDC_NEXT_CLIENT_SECRET: z.string().min(1).optional(),
    OIDC_NEXT_DISCOVERY_URL: httpUrlSchema.optional(),
    TEMPLATE_REPOSITORIES: repositories,
    PDF_STORAGE_DIR: z.string().min(1).default(join(tmpdir(), "neoreport-pdfs")),
    PDF_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
    PDF_MAX_MIB: z.coerce.number().int().min(1).default(1024),
    AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
    RABBITMQ_URL: z.url({ protocol: /^amqps?$/ }).optional(),
  })
  .and(dmsSchema)
  .transform(
    ({ OIDC_NEXT_ISSUER: issuer, OIDC_NEXT_CLIENT_ID: clientId, OIDC_NEXT_DISCOVERY_URL: discoveryUrl, ...env }) => ({
      ...env,
      APP_PATH: env.DMS_ADAPTER === "dvelop" ? env.DVELOP_APP_PATH : "",
      OIDC_DISCOVERY_URL: env.OIDC_DISCOVERY_URL ?? oidcDiscoveryUrl(env.OIDC_ISSUER),
      OIDC_NEXT:
        issuer && clientId ? { issuer, clientId, discoveryUrl: discoveryUrl ?? oidcDiscoveryUrl(issuer) } : undefined,
    }),
  );

export type Environment = z.infer<typeof envSchema> & { OIDC_LOCKED: boolean };

export function parseEnv(variables: Record<string, string | undefined>): Environment {
  // WHY: .env files and Compose write an unset variable as an empty one
  const source = Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== ""));
  const { data: env, error } = envSchema.safeParse(source);
  if (error) {
    const problems = error.issues.map(({ path, message }) => {
      const name = path.join(".");
      return path.length === 1 && source[name] === undefined
        ? `${name} is missing (required by DMS_ADAPTER=${source.DMS_ADAPTER})`
        : `${name}: ${message}`;
    });
    throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }
  if (env.BOOTSTRAP_ADMIN_SUBJECT && !source.OIDC_ISSUER)
    throw new Error("BOOTSTRAP_ADMIN_SUBJECT requires an explicit OIDC_ISSUER");
  if (
    [
      source.OIDC_NEXT_ISSUER,
      source.OIDC_NEXT_CLIENT_ID,
      source.OIDC_NEXT_CLIENT_SECRET,
      source.OIDC_NEXT_DISCOVERY_URL,
    ].some((setting) => setting !== undefined) &&
    (!env.OIDC_NEXT || !source.OIDC_ISSUER || !source.OIDC_CLIENT_ID)
  )
    throw new Error("Staging OIDC requires issuer and client ID for both current and next provider");
  return {
    ...env,
    OIDC_LOCKED: [source.OIDC_ISSUER, source.OIDC_CLIENT_ID, source.OIDC_CLIENT_SECRET, source.OIDC_DISCOVERY_URL].some(
      (setting) => setting !== undefined,
    ),
  };
}
