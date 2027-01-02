import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, expect } from "@playwright/test";
import { dvelopAppPath, fakeDvelopUrl } from "./playwright.config";

const camelImage = "apache/camel-jbang:4.24.0";
export const camelDir = join(import.meta.dirname, "../camel");
export const neoreport = fakeDvelopUrl + dvelopAppPath;

export async function createBatchKey(context: BrowserContext): Promise<{ key: { id: string }; secret: string }> {
  await context.addCookies(JSON.parse(process.env.E2E_ADMIN_COOKIES!));
  const created = await context.request.post(neoreport + "/api/v1/admin/api-keys", {
    data: { name: "Apache Camel " + Date.now(), scope: "batch" },
  });
  expect(created.status()).toBe(201);
  return created.json();
}

const docker = (...args: string[]) => new Promise((resolve) => spawn("docker", args).on("close", resolve));

export async function startCamel(routes: string, secret: string, url: string, folders: string[], ...options: string[]) {
  const data = await mkdtemp(join(tmpdir(), "neoreport-camel-"));
  const dirs = [data, ...folders.map((folder) => join(data, folder))];
  await dirs.reduce(
    (previous, dir) => previous.then(() => mkdir(dir, { recursive: true })),
    Promise.resolve<unknown>(0),
  );
  // WHY: the container user of the image is not the user running the tests
  await Promise.all(dirs.map((dir) => chmod(dir, 0o777)));
  const name = "neoreport-camel-e2e-" + crypto.randomUUID();
  let log = "";
  const attach = (...args: string[]) => {
    const container = spawn("docker", args);
    container.stdout.on("data", (chunk) => (log += chunk));
    container.stderr.on("data", (chunk) => (log += chunk));
  };
  const mavenCache = process.env.CAMEL_MAVEN_CACHE;
  attach(
    "run",
    "--name",
    name,
    "--network",
    "host",
    "-v",
    `${camelDir}:/camel:ro`,
    "-v",
    `${data}:/data`,
    ...(mavenCache ? ["-v", `${mavenCache}:/home/ubuntu/.m2:ro`] : []),
    "-w",
    "/camel",
    "-e",
    "IMPORT_DIR=/data",
    "-e",
    `NEOREPORT_URL=${url}`,
    "-e",
    `NEOREPORT_API_KEY=${secret}`,
    camelImage,
    "run",
    routes,
    ...options,
  );
  return {
    data,
    log: () => log,
    stop: () => docker("stop", name),
    restart: () => attach("start", "-a", name),
    remove: async () => {
      await docker("rm", "-f", name);
      await rm(data, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
