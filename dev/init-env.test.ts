import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "../packages/shared/src/env";
import { parseArgs, renderEnvTemplate, writeAtomically } from "./init-env";

const exampleTemplate = readFileSync(resolve(import.meta.dir, "../.env.example"), "utf8");

function parseDotenv(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const sep = line.indexOf("=");
    if (line && !line.startsWith("#") && sep > 0) result[line.slice(0, sep)] = line.slice(sep + 1);
  }
  return result;
}

describe("renderEnvTemplate", () => {
  it("fills random placeholders with fresh values", async () => {
    const template = "A=<random:hex:16>\nB=prefix<random:base64:32>\n";
    const first = parseDotenv(await renderEnvTemplate(template));
    const second = parseDotenv(await renderEnvTemplate(template));
    expect(first.A).toMatch(/^[0-9a-f]{32}$/);
    expect(first.B).toMatch(/^prefix[A-Za-z0-9_-]{43}$/);
    expect(first.A).not.toBe(second.A);
  });

  it("keeps comments and line endings unchanged", async () => {
    const rendered = await renderEnvTemplate("# KEY=<random:hex:4>\r\nX=1\r\n");
    expect(rendered).toBe("# KEY=<random:hex:4>\nX=1\n");
    expect(await renderEnvTemplate("X=1")).toBe("X=1");
  });

  it("takes required values from the environment", async () => {
    const seen: Array<[string, number]> = [];
    const rendered = await renderEnvTemplate("SECRET=<required:SECRET>\n", {
      env: { SECRET: "s3cret" },
      onSet: (name, length) => seen.push([name, length]),
    });
    expect(rendered).toBe("SECRET=s3cret\n");
    expect(seen).toEqual([["SECRET", 6]]);
  });

  it("prompts for required values missing from the environment", async () => {
    const rendered = await renderEnvTemplate("SECRET=<required:SECRET>", {
      env: { SECRET: "<required:SECRET>" },
      prompt: async (name) => `typed-${name}`,
    });
    expect(rendered).toBe("SECRET=typed-SECRET");
  });

  it("rejects missing, empty and multi-line required values", async () => {
    const template = "SECRET=<required:SECRET>";
    await expect(renderEnvTemplate(template)).rejects.toThrow("SECRET is required: export SECRET or run in a terminal");
    await expect(renderEnvTemplate(template, { prompt: async () => "" })).rejects.toThrow("SECRET is required");
    await expect(renderEnvTemplate(template, { env: { SECRET: "a\nb" } })).rejects.toThrow(
      "SECRET must be a single line",
    );
  });

  it("quotes values that Compose would change", async () => {
    const rendered = await renderEnvTemplate("SECRET=<required:SECRET>", { env: { SECRET: `a$b'c #d"e\\` } });
    expect(rendered).toBe(String.raw`SECRET="a\$b'c #d\"e\\"`);
  });

  it("leaves an optional value empty when it is missing or skipped", async () => {
    const template = "SECRET=<optional:SECRET>";
    expect(await renderEnvTemplate(template)).toBe("SECRET=");
    expect(await renderEnvTemplate(template, { prompt: async () => "" })).toBe("SECRET=");
    expect(await renderEnvTemplate(template, { env: { SECRET: "s3cret" } })).toBe("SECRET=s3cret");
  });

  it("rejects unsupported placeholders", async () => {
    const templates = ["A=<random:hex:0>", "A=<random:md5:4>", "A=<required:A><required:B>"];
    await Promise.all(
      templates.map((template) =>
        expect(renderEnvTemplate(template, { env: { A: "a", B: "b" } })).rejects.toThrow("unsupported placeholder"),
      ),
    );
  });

  it("asks for the public URL and the provider and renders .env.example into a valid configuration", async () => {
    const answers: Record<string, string> = {
      BETTER_AUTH_URL: "https://neoreport.example.com",
      OIDC_ISSUER: "https://login.example.com",
      OIDC_CLIENT_ID: "neoreport",
      OIDC_CLIENT_SECRET: "",
    };
    const asked: string[] = [];
    const prompt = async (name: string) => {
      asked.push(name);
      return answers[name]!;
    };
    const env = parseDotenv(await renderEnvTemplate(exampleTemplate, { prompt }));
    expect(asked).toEqual(Object.keys(answers));
    expect(env).toMatchObject(answers);
    expect(env.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{64}$/);
    expect(parseEnv(env).BETTER_AUTH_SECRET?.length).toBeGreaterThanOrEqual(32);
  });
});

describe("parseArgs", () => {
  it("uses defaults without arguments", () => {
    expect(parseArgs([], "/repo/.env")).toEqual({ out: "/repo/.env", force: false, help: false });
  });

  it("parses short and long flags", () => {
    expect(parseArgs(["-o", "/tmp/a.env", "-f", "-h"], "/repo/.env")).toEqual({
      out: "/tmp/a.env",
      force: true,
      help: true,
    });
    expect(parseArgs(["--output", "b.env", "--force"], "/repo/.env")).toEqual({
      out: resolve("b.env"),
      force: true,
      help: false,
    });
  });

  it("rejects unknown arguments and a missing output path", () => {
    expect(() => parseArgs(["--output"], "/repo/.env")).toThrow("--output needs a path");
    expect(() => parseArgs(["--bogus"], "/repo/.env")).toThrow("unknown argument: --bogus");
  });
});

describe("writeAtomically", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("replaces the target with mode 600", () => {
    dir = mkdtempSync(join(tmpdir(), "init-env-"));
    const target = join(dir, ".env");
    writeFileSync(target, "OLD=1\n", { mode: 0o644 });
    writeAtomically(target, "NEW=1\n");
    expect(readFileSync(target, "utf8")).toBe("NEW=1\n");
    if (process.platform !== "win32") expect(statSync(target).mode & 0o777).toBe(0o600);
  });
});
