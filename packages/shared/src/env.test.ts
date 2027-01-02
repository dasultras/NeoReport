import { describe, expect, test } from "bun:test";
import { parseEnv } from "./env";

describe("environment", () => {
  test("provides local development defaults", () => {
    const env = parseEnv({});

    expect(env.HOST).toBe("127.0.0.1");
    expect(env.PORT).toBe(3000);
    expect(env.DATABASE_URL).toStartWith("postgres://");
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();
    expect(env.OIDC_DISCOVERY_URL).toBe(`${env.OIDC_ISSUER}/.well-known/openid-configuration`);
    expect(env.TEMPLATE_REPOSITORIES).toEqual([]);
    expect(env.DMS_ADAPTER).toBeUndefined();
    expect(env.PDF_STORAGE_DIR).toEndWith("neoreport-pdfs");
    expect(env.PDF_RETENTION_DAYS).toBe(7);
    expect(env.PDF_MAX_MIB).toBe(1024);
    expect(env.AUDIT_RETENTION_DAYS).toBe(0);
    expect(env.RABBITMQ_URL).toBeUndefined();
  });

  test("binds automatic setup to an explicitly configured issuer", () => {
    expect(() => parseEnv({ BOOTSTRAP_ADMIN_SUBJECT: "admin-sub" })).toThrow();
    const values = { OIDC_ISSUER: "https://id.example.test", BOOTSTRAP_ADMIN_SUBJECT: "admin-sub" };
    expect(parseEnv(values)).toMatchObject(values);
  });

  test("accepts independent template repositories and rejects duplicate IDs", () => {
    const source = { id: "hr", name: "Personal", url: "https://example.test/hr.git" };
    expect(parseEnv({ TEMPLATE_REPOSITORIES: JSON.stringify([source]) }).TEMPLATE_REPOSITORIES).toEqual([
      { ...source, branch: "main" },
    ]);
    expect(() => parseEnv({ TEMPLATE_REPOSITORIES: JSON.stringify([source, source]) })).toThrow();
    expect(() =>
      parseEnv({ TEMPLATE_REPOSITORIES: JSON.stringify([{ ...source, branch: "neoreport/reviews/unsafe" }]) }),
    ).toThrow();
  });

  test("requires both Alfresco URLs", () => {
    const source = { DMS_ADAPTER: "alfresco", ALFRESCO_URL: "https://dms.example.com/alfresco" };
    expect(() => parseEnv(source)).toThrow();
    expect(() => parseEnv({ ...source, ALFRESCO_APP_URL: "file:///aca" })).toThrow();
    const env = { ...source, ALFRESCO_APP_URL: "https://aca.example.com" };
    expect(parseEnv(env)).toMatchObject(env);
  });

  test("accepts a Paperless-ngx DMS adapter", () => {
    const source = { DMS_ADAPTER: "paperless", PAPERLESS_URL: "http://127.0.0.1:8000", PAPERLESS_TOKEN: "token" };
    expect(parseEnv(source)).toMatchObject(source);
  });

  test("accepts a d.velop DMS adapter", () => {
    const env = parseEnv({
      DMS_ADAPTER: "dvelop",
      DVELOP_BASE_URL: "https://dms.example.com",
    });
    expect(env).toMatchObject({
      DMS_ADAPTER: "dvelop",
      DVELOP_BASE_URL: "https://dms.example.com",
      DVELOP_APP_PATH: "/neoreport",
      APP_PATH: "/neoreport",
    });
  });

  test("derives the app path only from an active d.velop adapter", () => {
    const paths = { APP_PATH: "/ignored", DVELOP_APP_PATH: "/berichte" };
    expect(parseEnv(paths).APP_PATH).toBe("");
    expect(parseEnv({ ...paths, DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com" }).APP_PATH).toBe(
      "/berichte",
    );
  });

  test("distinguishes an optional d.velop login policy from a locked false", () => {
    const source = { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com" };
    expect(parseEnv(source)).not.toHaveProperty("DVELOP_REQUIRE_OIDC");
    for (const value of ["true", "false"])
      expect(parseEnv({ ...source, DVELOP_REQUIRE_OIDC: value })).toMatchObject({
        DVELOP_REQUIRE_OIDC: value === "true",
      });
    expect(() => parseEnv({ ...source, DVELOP_REQUIRE_OIDC: "nope" })).toThrow();
  });

  test("locks sign-in only when a provider setting is explicitly provisioned", () => {
    expect(parseEnv({}).OIDC_LOCKED).toBe(false);
    for (const setting of [
      { OIDC_ISSUER: "https://id.example.test" },
      { OIDC_CLIENT_SECRET: "secret" },
      { OIDC_DISCOVERY_URL: "https://id.example.test/discovery" },
      { OIDC_CLIENT_ID: "test" },
    ])
      expect(parseEnv(setting).OIDC_LOCKED).toBe(true);
  });

  test("stages only a complete target alongside an explicit current provider", () => {
    const active = { OIDC_ISSUER: "https://old.example.test", OIDC_CLIENT_ID: "old" };
    const next = { OIDC_NEXT_ISSUER: "https://next.example.test/", OIDC_NEXT_CLIENT_ID: "new" };
    expect(() => parseEnv(next)).toThrow();
    expect(() => parseEnv({ ...active, OIDC_NEXT_CLIENT_SECRET: "secret" })).toThrow();
    expect(() => parseEnv({ ...active, OIDC_NEXT_ISSUER: next.OIDC_NEXT_ISSUER })).toThrow();
    expect(parseEnv({ ...active, ...next })).toMatchObject({
      OIDC_LOCKED: true,
      OIDC_NEXT: {
        issuer: next.OIDC_NEXT_ISSUER,
        clientId: next.OIDC_NEXT_CLIENT_ID,
        discoveryUrl: "https://next.example.test/.well-known/openid-configuration",
      },
    });
  });

  test("derives the discovery URL from an issuer with trailing slash", () => {
    expect(parseEnv({ OIDC_ISSUER: "https://login.example.com/tenant/" }).OIDC_DISCOVERY_URL).toBe(
      "https://login.example.com/tenant/.well-known/openid-configuration",
    );
  });

  test("accepts explicit deployment configuration", () => {
    const source = {
      HOST: "0.0.0.0",
      DATABASE_URL: "postgresql://app:secret@postgres:5432/neoreport",
      BETTER_AUTH_URL: "https://neoreport.example.com",
      OIDC_DISCOVERY_URL: "https://login.example.com/.well-known/openid-configuration",
    };
    expect(
      parseEnv({ ...source, PORT: "8080", PDF_STORAGE_DIR: "/var/lib/neoreport/pdfs", PDF_RETENTION_DAYS: "30" }),
    ).toMatchObject({ ...source, PORT: 8080, PDF_STORAGE_DIR: "/var/lib/neoreport/pdfs", PDF_RETENTION_DAYS: 30 });
  });

  test.each([
    { PORT: "0" },
    { PORT: "65536" },
    { PORT: "not-a-port" },
    { DATABASE_URL: "mysql://app@db/neoreport" },
    { BETTER_AUTH_SECRET: "too-short" },
    { BETTER_AUTH_URL: "file:///tmp/app" },
    { OIDC_ISSUER: "ftp://login.example.com" },
    { TEMPLATE_REPOSITORIES: "malformed" },
    { TEMPLATE_REPOSITORIES: '[{"id":"../unsafe","url":"https://example.test/a","name":"Unsafe"}]' },
    { PDF_RETENTION_DAYS: "0" },
    { PDF_RETENTION_DAYS: "1.5" },
    { PDF_MAX_MIB: "-1" },
    { PDF_MAX_MIB: "9007199254740993" },
    { AUDIT_RETENTION_DAYS: "-1" },
    { AUDIT_RETENTION_DAYS: "1.5" },
    { DMS_ADAPTER: "dvelop" },
    { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "ftp://dms.example.com" },
    { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com", DVELOP_APP_PATH: "neoreport" },
    { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com", DVELOP_APP_PATH: "//evil.example.com" },
    { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com", DVELOP_APP_PATH: "/." },
    { DMS_ADAPTER: "dvelop", DVELOP_BASE_URL: "https://dms.example.com", DVELOP_APP_PATH: "/.." },
    { DMS_ADAPTER: "paperless" },
    { DMS_ADAPTER: "paperless", PAPERLESS_URL: "http://127.0.0.1:8000" },
    { DMS_ADAPTER: "paperless", PAPERLESS_URL: "ftp://paperless", PAPERLESS_TOKEN: "token" },
    { DMS_ADAPTER: "paperless", PAPERLESS_URL: "http://127.0.0.1:8000", PAPERLESS_TOKEN: "" },
  ])("rejects invalid configuration: %j", (source) => {
    expect(() => parseEnv(source)).toThrow();
  });

  test("treats empty values as not set", () => {
    const names = ["RABBITMQ_URL", "DMS_ADAPTER", "OIDC_ISSUER", "OIDC_CLIENT_SECRET", "OIDC_NEXT_ISSUER", "PORT"];
    expect(parseEnv(Object.fromEntries(names.map((name) => [name, ""])))).toEqual(parseEnv({}));
  });

  test.each([
    [
      { DMS_ADAPTER: "paperless", PAPERLESS_URL: "http://127.0.0.1:8000" },
      "PAPERLESS_TOKEN is missing (required by DMS_ADAPTER=paperless)",
    ],
    [{ DMS_ADAPTER: "paperles" }, "DMS_ADAPTER: expected alfresco, paperless or dvelop"],
    [{ PORT: "0", RABBITMQ_URL: "localhost" }, "PORT: Too small: expected number to be >=1; RABBITMQ_URL: Invalid URL"],
  ])("names the wrong variables in one line: %j", (source, problems) => {
    expect(() => parseEnv(source)).toThrow(new Error(`Invalid configuration: ${problems}`));
  });
});
