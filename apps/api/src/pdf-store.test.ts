import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PdfTooLargeError, createPdfStore } from "./pdf-store";

const day = 24 * 60 * 60 * 1000;
const kib = 1024;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "neoreport-pdf-store-"));
});

afterEach(() => rm(dir, { recursive: true, force: true }));

function store(maxMiB = 1) {
  return createPdfStore({ PDF_STORAGE_DIR: dir, PDF_RETENTION_DAYS: 7, PDF_MAX_MIB: maxMiB });
}

function pdf(size: number, fill = 1): ArrayBuffer {
  return new Uint8Array(size).fill(fill).buffer;
}

async function age(id: string, ms: number) {
  const time = new Date(Date.now() - ms);
  await utimes(join(dir, `${id}.pdf`), time, time);
}

describe("PDF store", () => {
  test("serves a stored PDF from a fresh store on the same directory", async () => {
    const id = crypto.randomUUID();
    await store().write(id, pdf(10, 7));

    expect(new Uint8Array((await store().read(id))!)).toEqual(new Uint8Array(10).fill(7));
    expect(await store().has(id)).toBe(true);
  });

  test("stops serving a PDF after the retention period, before any prune deletes it", async () => {
    const id = crypto.randomUUID();
    await store().write(id, pdf(10));
    await age(id, 7 * day + 1000);

    expect(await store().read(id)).toBeUndefined();
    expect(await store().has(id)).toBe(false);
    expect(await readdir(dir)).toEqual([`${id}.pdf`]);
  });

  test("prune deletes expired PDFs and stale temp files but keeps fresh PDFs and foreign files", async () => {
    const [expired, fresh, interrupted] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await store().write(expired, pdf(10));
    await store().write(fresh, pdf(10));
    await age(expired, 8 * day);
    const old = new Date(Date.now() - 8 * day);
    await writeFile(join(dir, `${interrupted}.tmp`), "partial");
    await utimes(join(dir, `${interrupted}.tmp`), old, old);
    await writeFile(join(dir, "notes.txt"), "not ours");
    await utimes(join(dir, "notes.txt"), old, old);
    await mkdir(join(dir, "lost+found"));

    expect(await store().read(interrupted)).toBeUndefined();
    await store().prune();

    expect((await readdir(dir)).toSorted()).toEqual([`${fresh}.pdf`, "lost+found", "notes.txt"]);
  });

  test("evicts the oldest PDFs of the shared pool when a new PDF would exceed the limit", async () => {
    const [direct, batchItem, next] = [crypto.randomUUID(), Bun.randomUUIDv7(), crypto.randomUUID()];
    await store().write(direct, pdf(400 * kib));
    await age(direct, 2000);
    await store().write(batchItem, pdf(400 * kib));
    await age(batchItem, 1000);

    await store().write(next, pdf(400 * kib));

    expect(await store().has(direct)).toBe(false);
    expect(await store().has(batchItem)).toBe(true);
    expect(await store().has(next)).toBe(true);
  });

  test("rejects a PDF larger than the whole limit and keeps every stored PDF", async () => {
    const kept = crypto.randomUUID();
    await store().write(kept, pdf(900 * kib));

    const tooLarge = crypto.randomUUID();
    await expect(store().write(tooLarge, pdf(1024 * kib + 1))).rejects.toBeInstanceOf(PdfTooLargeError);

    expect(await store().has(kept)).toBe(true);
    expect(await readdir(dir)).toEqual([`${kept}.pdf`]);
  });

  test("serializes concurrent writes so the limit holds", async () => {
    const shared = store();
    const ids = Array.from({ length: 5 }, () => crypto.randomUUID());

    await Promise.all(ids.map((id) => shared.write(id, pdf(300 * kib))));

    expect(await readdir(dir)).toHaveLength(3);
    expect(await shared.has(ids.at(-1)!)).toBe(true);
  });

  test("rejects render ids that are no UUIDs", async () => {
    await expect(store().write("../escape", pdf(10))).rejects.toThrow("Invalid render id");
    await expect(store().read("../escape")).rejects.toThrow("Invalid render id");
  });
});
