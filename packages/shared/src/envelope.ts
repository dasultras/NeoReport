import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  decodePDFRawStream,
} from "pdf-lib";

export type Envelope = { payload: unknown; schema: unknown; manifest: unknown };

function readJson(stream: PDFRawStream): unknown {
  return JSON.parse(new TextDecoder().decode(decodePDFRawStream(stream).decode()));
}

export async function extractEnvelope(pdf: Uint8Array | ArrayBuffer): Promise<Envelope | undefined> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  const files = new Map<string, PDFRawStream>();
  for (const reference of document.catalog.lookupMaybe(PDFName.of("AF"), PDFArray)?.asArray() ?? []) {
    const spec = document.context.lookup(reference, PDFDict);
    const name = spec.lookupMaybe(PDFName.of("UF"), PDFString, PDFHexString)?.decodeText();
    const stream = spec.lookupMaybe(PDFName.of("EF"), PDFDict)?.lookup(PDFName.of("F"));
    if (name && stream instanceof PDFRawStream) files.set(name, stream);
  }

  const [payload, schema, manifest] = ["payload.json", "schema.json", "manifest.json"].map((name) => files.get(name));
  if (!payload || !schema || !manifest) return undefined;
  return { payload: readJson(payload), schema: readJson(schema), manifest: readJson(manifest) };
}
