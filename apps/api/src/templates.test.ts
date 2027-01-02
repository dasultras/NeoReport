import { cloneDemo, demoSource } from "./test-source";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractEnvelope } from "@neoreport/shared/envelope";
import { $ } from "bun";
import {
  type TemplateRepo,
  loadTemplateRepo,
  render,
  scanTemplateRepo,
  templateRepos,
  validatePayload,
} from "./templates";

let workDir: string;
let source: typeof demoSource;
let repo: TemplateRepo;

function template(id: string) {
  const found = repo.templates.get(id);
  if (!found) throw new Error(`missing template ${id}`);
  return found;
}

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "neoreport-templates-"));
  source = await cloneDemo(join(workDir, "source"));
  repo = await loadTemplateRepo(source, join(workDir, "repo"));
}, 60_000);

afterAll(() => rm(workDir, { recursive: true, force: true }));

async function scanSchema(schema: object) {
  const dir = await mkdtemp(join(workDir, "internal-"));
  await $`git init --quiet ${dir}`;
  await $`git -C ${dir} -c user.name=Test -c user.email=test@example.test commit --allow-empty -qm fixture`;
  await Bun.write(join(dir, "templates/brief/main.typ"), "Brief");
  await Bun.write(join(dir, "templates/brief/schema.json"), JSON.stringify({ "x-template-id": "brief", ...schema }));
  return scanTemplateRepo(dir, demoSource);
}
const internal = { type: "string", "x-internal": true };
const internalNote = { properties: { vermerk: internal } };

describe("template repository", () => {
  test("lists the demo templates from a fresh clone", () => {
    expect([...repo.templates.keys()].toSorted()).toEqual(["arbeitszeugnis", "brief", "rechnung"]);
    expect(template("rechnung")).toMatchObject({ title: "Rechnung", schema: { type: "object" } });
    expect(repo.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(repo.typstVersion).toBe("0.14.2");
    expect(repo.files).toContain("templates/rechnung/main.typ");
    expect(repo.files).toContain("fonts/FiraSans-Regular.ttf");
    expect([...repo.files].filter((path) => path.startsWith(".") || path.includes("/."))).toEqual([]);
  });

  test("rejects payloads that violate the schema", () => {
    expect(validatePayload(template("rechnung"), { kunde: {} }, repo.validator)).toContainEqual({
      property: ".kunde.name",
      message: "must have required property 'name'",
    });
  });

  test("names a field missing under a condition by key, without the condition itself", async () => {
    const example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
    delete example.kunde.ust_id;
    example.konditionen.reverse_charge = true;
    expect(validatePayload(template("rechnung"), example, repo.validator)).toEqual([
      { property: ".kunde.ust_id", message: "must have required property 'ust_id'" },
    ]);
  });

  test.each([{}, { "x-template-id": "brief#2" }, { "x-template-id": "brief?2" }, { "x-template-id": "brief%20neu" }])(
    "rejects missing or invalid IDs in direct template folders: %j",
    async (schema) => {
      const dir = await mkdtemp(join(workDir, "invalid-id-"));
      await $`git init --quiet ${dir}`;
      const path = join(dir, "templates/brief");
      await Bun.write(join(path, "main.typ"), "Brief");
      await Bun.write(join(path, "schema.json"), JSON.stringify(schema));
      await expect(scanTemplateRepo(dir, demoSource)).rejects.toThrow("Invalid or missing template ID");
    },
  );

  test("requires unique explicit IDs for nested templates", async () => {
    const dir = join(workDir, "invalid-catalog");
    await $`git init --quiet ${dir}`;
    const first = join(dir, "templates/50/Erstes Schreiben");
    const second = join(dir, "templates/50/Zweites Schreiben");
    await Bun.write(join(first, "main.typ"), "Erstes Schreiben");
    await Bun.write(join(first, "schema.json"), "{}");
    await expect(scanTemplateRepo(dir, demoSource)).rejects.toThrow("Invalid or missing template ID");

    const schema = JSON.stringify({ "x-template-id": "schreiben" });
    await Bun.write(join(first, "schema.json"), schema);
    await Bun.write(join(second, "main.typ"), "Zweites Schreiben");
    await Bun.write(join(second, "schema.json"), schema);
    await expect(scanTemplateRepo(dir, demoSource)).rejects.toThrow("Duplicate template ID schreiben");
  });

  test("rejects schemas that share an $id, because one validator checks both", async () => {
    const dir = join(workDir, "duplicate-schema-id");
    await $`git init --quiet ${dir}`;
    await Promise.all(
      ["brief", "kopie"].map(async (name) => {
        const schema = { $id: "https://example.org/brief", "x-template-id": name };
        await Bun.write(join(dir, "templates", name, "main.typ"), name);
        await Bun.write(join(dir, "templates", name, "schema.json"), JSON.stringify(schema));
      }),
    );
    await expect(scanTemplateRepo(dir, demoSource)).rejects.toThrow(
      "Duplicate $id https://example.org/brief in templates/",
    );
  });

  test.each([
    [{ allOf: [{ if: { required: ["art"] }, else: internalNote }] }, "#/allOf/0/else/properties/vermerk"],
    [{ dependencies: { art: { oneOf: [internalNote] } } }, "#/dependencies/art/oneOf/0/properties/vermerk"],
    [{ properties: { extra: { additionalProperties: internal } } }, "#/properties/extra/additionalProperties"],
    [{ patternProperties: { definitions: internal } }, "#/patternProperties/definitions"],
    [{ properties: { zeile: { type: "array", items: [internal] } } }, "#/properties/zeile/items/0"],
    [{ $defs: { Vermerk: internal }, anyOf: [{ $ref: "#/$defs/Vermerk" }] }, "#/anyOf/0"],
    [
      { $defs: { Akte: internalNote }, properties: { akte: { $ref: "#/$defs/Akte", properties: {} } } },
      "#/properties/akte/properties/vermerk",
    ],
  ])("rejects x-internal where it would reach the PDF: %j", async (schema, location) => {
    await expect(scanSchema(schema)).rejects.toThrow(
      `Invalid templates/brief/schema.json: x-internal is only supported in properties and items, not at ${location}`,
    );
  });

  test("rejects references the form and the PDF filter cannot follow", async () => {
    const schema = {
      $id: "https://example.org/akte",
      $defs: { Text: { type: "object" } },
      anyOf: [{ $ref: "https://example.org/akte#/$defs/Text" }],
    };
    await expect(scanSchema(schema)).rejects.toThrow(
      "Invalid templates/brief/schema.json: $ref must start with # at #/anyOf/0",
    );
  });

  test("accepts conditions without x-internal next to filtered fields", async () => {
    const { templates } = await scanSchema({
      "x-quelle": { $ref: "kein Schema" },
      $defs: { Knoten: { properties: { vermerk: internal, kinder: { items: { $ref: "#/$defs/Knoten" } } } } },
      properties: { art: { type: "string", examples: [{ $ref: "kein Schema" }] }, akte: { $ref: "#/$defs/Knoten" } },
      allOf: [{ if: { properties: { art: { const: "a" } } }, else: { properties: { text: { type: "string" } } } }],
    });
    expect([...templates.keys()]).toEqual(["brief"]);
  });

  test("keeps referenced internal values out of the PDF envelope", async () => {
    const invoice = template("rechnung");
    const schema = {
      ...invoice.schema,
      $defs: { ...invoice.schema.$defs, PilotInternal: { type: "string" as const, "x-internal": true } },
      properties: { ...invoice.schema.properties, pilotInternal: { $ref: "#/$defs/PilotInternal" } },
    };
    const example = await Bun.file(join(repo.dir, "templates/rechnung/example.json")).json();
    const pdf = await render(repo, { ...invoice, schema }, { ...example, pilotInternal: "internal fixture value" });
    const envelope = await extractEnvelope(pdf);
    expect(envelope?.payload).toMatchObject({ kunde: example.kunde });
    expect(envelope?.payload).not.toHaveProperty("pilotInternal");
  });

  test("renders every example as PDF/A-3b with a lossless envelope", async () => {
    const pdfDir = join(workDir, "pdf");
    await mkdir(pdfDir);
    await Promise.all(
      [...repo.templates.values()].map(async ({ id, schema }) => {
        const example = await Bun.file(join(repo.dir, "templates", id, "example.json")).json();
        const pdf = await render(repo, template(id), example);
        await Bun.write(join(pdfDir, `${id}.pdf`), pdf);

        const embedded = structuredClone(example);
        if (id === "rechnung") delete embedded.rechnung.kostenstelle;
        expect(await extractEnvelope(pdf)).toEqual({
          payload: embedded,
          schema,
          manifest: {
            templateRepoId: "demo",
            templateId: id,
            commitSha: repo.commitSha,
            typstVersion: repo.typstVersion,
          },
        });
      }),
    );

    const report =
      await $`docker run --rm -v ${pdfDir}:/data:ro verapdf/cli:v1.30.4 --format text --recurse /data`.text();
    expect(report.trim().split("\n").toSorted()).toEqual([
      "PASS /data/arbeitszeugnis.pdf 3b",
      "PASS /data/brief.pdf 3b",
      "PASS /data/rechnung.pdf 3b",
    ]);
  }, 120_000);

  test("a reload swaps in a fresh clone and keeps the previous one for running renders", async () => {
    const reloaded = await loadTemplateRepo(source, join(workDir, "repo"));

    expect(templateRepos.get(demoSource.id)).toBe(reloaded);
    expect(reloaded.dir).not.toBe(repo.dir);
    expect(await Bun.file(join(repo.dir, "templates/rechnung/main.typ")).exists()).toBe(true);
  }, 60_000);
});
