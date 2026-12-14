import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { fakeBindings } from "../packages/adapter-dvelop/src/fake-dvelop";
import { parseEnv } from "../packages/shared/src/env";

// WHY: the upstream demo repo has no x-dms-property yet, so the E2E maps the invoice fields itself
const dir = process.argv[2];
if (!dir) throw new Error("usage: bun e2e/templates.ts <directory>");

await rm(dir, { recursive: true, force: true });
await $`git clone --quiet --depth 1 ${parseEnv({}).GIT_REPO_URL} ${dir}`;
const schemaPath = join(dir, "templates/rechnung/schema.json");
const schema = await Bun.file(schemaPath).json();
const { kunde, rechnung } = schema.properties;
kunde.properties.name["x-dms-property"] = "correspondent";
kunde.properties.kundennummer["x-dms-property"] = "Kundennummer";
rechnung.properties.nummer["x-dms-property"] = "title";
rechnung.properties.datum["x-dms-property"] = "created";
rechnung.properties.kostenstelle["x-dms-property"] = "Kostenstelle";
await Bun.write(schemaPath, JSON.stringify(schema, null, 2));
await Bun.write(join(dir, "templates/rechnung/dms-bindings.json"), JSON.stringify(fakeBindings, null, 2));
const letters = join(dir, "templates/50/Übungen");
await mkdir(letters, { recursive: true });
const letter = join(letters, "Geschäftsbrief");
await rename(join(dir, "templates/brief"), letter);
const letterSchema = Bun.file(join(letter, "schema.json"));
await Bun.write(letterSchema, JSON.stringify({ ...(await letterSchema.json()), "x-template-id": "brief" }, null, 2));
await $`git -C ${dir} add -A`;
await $`git -C ${dir} -c user.name=E2E -c user.email=e2e@neoreport.local commit --quiet -m ${"test: prepare template fixtures"}`;
