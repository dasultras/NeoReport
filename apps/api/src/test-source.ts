import { $ } from "bun";

export const demoSource = {
  id: "demo",
  name: "Demo",
  branch: "main",
  url: "https://github.com/dasultras/NeoReport-Vorlagen.git",
};

export async function cloneDemo(dir: string) {
  await $`git clone --quiet --depth 1 --branch ${demoSource.branch} ${demoSource.url} ${dir}`;
  await $`git -C ${dir} rm -q --ignore-unmatch -- 'templates/*/access.json'`;
}
