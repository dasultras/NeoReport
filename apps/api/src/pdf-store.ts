import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Environment } from "@neoreport/shared/env";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const renderIdPattern = new RegExp(`^${uuid}$`);
const ownFilePattern = new RegExp(`^${uuid}\\.(pdf|tmp)$`);
// WHY: another process sharing the directory may still be writing a younger temp file
const staleTempMs = 60 * 60 * 1000;
const mib = 1024 * 1024;

export class PdfTooLargeError extends Error {}

export function pdfHeaders(fileName: string): Record<string, string> {
  return {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Cache-Control": "private, no-store",
  };
}

export type PdfStore = ReturnType<typeof createPdfStore>;

export function createPdfStore({
  PDF_STORAGE_DIR: dir,
  PDF_RETENTION_DAYS,
  PDF_MAX_MIB,
}: Pick<Environment, "PDF_STORAGE_DIR" | "PDF_RETENTION_DAYS" | "PDF_MAX_MIB">) {
  const retentionMs = PDF_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const maxBytes = PDF_MAX_MIB * mib;
  let queue: Promise<unknown> = Promise.resolve();

  function pathOf(renderId: string, extension: "pdf" | "tmp" = "pdf"): string {
    if (!renderIdPattern.test(renderId)) throw new Error("Invalid render id");
    return join(dir, `${renderId}.${extension}`);
  }

  // INVARIANT: every eviction and write runs one at a time, so concurrent writers cannot overshoot PDF_MAX_MIB
  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  }

  async function evict(incoming: number): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const now = Date.now();
    const files = await Promise.all(
      (await readdir(dir))
        .filter((name) => ownFilePattern.test(name))
        .map(async (name) => {
          const path = join(dir, name);
          const info = await stat(path).catch(() => undefined);
          return info && { path, temp: name.endsWith(".tmp"), size: info.size, age: now - info.mtimeMs };
        }),
    );
    const own = files.filter((file) => file !== undefined);
    const stale = own.filter((file) => file.age >= (file.temp ? staleTempMs : retentionMs));
    const kept = own.filter((file) => !file.temp && !stale.includes(file)).toSorted((a, b) => b.age - a.age);
    let total = kept.reduce((sum, file) => sum + file.size, 0);
    const evicted = [];
    for (const file of kept) {
      if (total + incoming <= maxBytes) break;
      evicted.push(file);
      total -= file.size;
    }
    await Promise.all([...stale, ...evicted].map((file) => rm(file.path, { force: true })));
  }

  async function freshPath(renderId: string): Promise<string | undefined> {
    const path = pathOf(renderId);
    const info = await stat(path).catch(() => undefined);
    return info && Date.now() - info.mtimeMs < retentionMs ? path : undefined;
  }

  return {
    async write(renderId: string, pdf: ArrayBuffer): Promise<void> {
      const path = pathOf(renderId);
      const temp = pathOf(renderId, "tmp");
      if (pdf.byteLength > maxBytes) {
        throw new PdfTooLargeError(
          `PDF of ${(pdf.byteLength / mib).toFixed(1)} MiB exceeds the PDF storage limit PDF_MAX_MIB=${PDF_MAX_MIB}`,
        );
      }
      await serialized(async () => {
        await evict(pdf.byteLength);
        try {
          await writeFile(temp, new Uint8Array(pdf), { mode: 0o600 });
          await rename(temp, path);
        } catch (error) {
          await rm(temp, { force: true });
          throw error;
        }
      });
    },
    async read(renderId: string): Promise<ArrayBuffer | undefined> {
      const path = await freshPath(renderId);
      return path
        ? Bun.file(path)
            .arrayBuffer()
            .catch(() => undefined)
        : undefined;
    },
    async has(renderId: string): Promise<boolean> {
      return (await freshPath(renderId)) !== undefined;
    },
    prune: () => serialized(() => evict(0)),
  };
}
