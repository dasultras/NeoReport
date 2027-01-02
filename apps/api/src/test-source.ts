import { access, cp, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const demoSource = {
  id: "demo",
  name: "Demo",
  branch: "main",
  url: "https://github.com/dasultras/NeoReport-Vorlagen.git",
};

// WHY: tests and demo data must not change with every commit to the demo repository, so raise this on purpose
const demoCommit = "466045a4e8a6e9d3ea7fad0af03d0a6745a491ee";
const demoCache = join(tmpdir(), `neoreport-demo-${demoCommit}`);

async function hasDemoCache() {
  return access(join(demoCache, ".git/HEAD")).then(
    () => true,
    () => false,
  );
}

async function ensureDemoCache() {
  if (await hasDemoCache()) return demoCache;
  const staging = await mkdtemp(join(tmpdir(), "neoreport-demo-stage-"));
  try {
    await Bun.$`git init --quiet -b ${demoSource.branch} ${staging}`;
    await Bun.$`git -C ${staging} fetch --quiet ${demoSource.url} ${demoCommit}`;
    await Bun.$`git -C ${staging} reset --quiet --hard FETCH_HEAD`;
    await Bun.$`git -C ${staging} rm -q --ignore-unmatch -- 'templates/*/access.json'`;
    await rename(staging, demoCache).catch(async (error) => {
      if (!(await hasDemoCache())) throw error;
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return demoCache;
}

export async function cloneDemo(dir: string) {
  await cp(await ensureDemoCache(), dir, { recursive: true });
  return { ...demoSource, url: pathToFileURL(dir).href };
}
