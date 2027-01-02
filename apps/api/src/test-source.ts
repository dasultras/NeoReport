import { pathToFileURL } from "node:url";

export const demoSource = {
  id: "demo",
  name: "Demo",
  branch: "main",
  url: "https://github.com/dasultras/NeoReport-Vorlagen.git",
};

// WHY: tests and demo data must not change with every commit to the demo repository, so raise this on purpose
const demoCommit = "466045a4e8a6e9d3ea7fad0af03d0a6745a491ee";

export async function cloneDemo(dir: string) {
  await Bun.$`git init --quiet -b ${demoSource.branch} ${dir}`;
  await Bun.$`git -C ${dir} fetch --quiet ${demoSource.url} ${demoCommit}`;
  await Bun.$`git -C ${dir} reset --quiet --hard FETCH_HEAD`;
  await Bun.$`git -C ${dir} rm -q --ignore-unmatch -- 'templates/*/access.json'`;
  return { ...demoSource, url: pathToFileURL(dir).href };
}
