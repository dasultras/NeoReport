import { describe, expect, test } from "bun:test";
import { AFRelationship, PDFDocument } from "pdf-lib";
import { extractEnvelope } from "./envelope";

async function pdfWith(files: Record<string, unknown>): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage();
  await Promise.all(
    Object.entries(files).map(([name, content]) =>
      document.attach(new TextEncoder().encode(JSON.stringify(content)), name, {
        mimeType: "application/json",
        afRelationship: AFRelationship.Data,
      }),
    ),
  );
  return document.save();
}

describe("extractEnvelope", () => {
  test("reads payload, schema and manifest", async () => {
    const files = {
      "payload.json": { kunde: { name: "Hofmann Bau GmbH" }, betrag: 1229.09 },
      "schema.json": { type: "object" },
      "manifest.json": { templateId: "rechnung" },
    };

    expect(await extractEnvelope(await pdfWith(files))).toEqual({
      payload: files["payload.json"],
      schema: files["schema.json"],
      manifest: files["manifest.json"],
    });
  });

  test("returns undefined without a complete envelope", async () => {
    expect(await extractEnvelope(await pdfWith({}))).toBeUndefined();
    expect(await extractEnvelope(await pdfWith({ "payload.json": {} }))).toBeUndefined();
  });
});
