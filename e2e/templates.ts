import { cp, mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { fakeBindings } from "../packages/adapter-dvelop/src/fake-dvelop";
import { cloneDemo } from "../apps/api/src/test-source";

// WHY: the upstream demo repo has no x-dms-property yet, so the E2E maps the invoice fields itself
const dir = process.argv[2];
if (!dir) throw new Error("usage: bun e2e/templates.ts <directory>");

await rm(dir, { recursive: true, force: true });
await cloneDemo(dir);
await cp("dev/hafenfuehrung", join(dir, "templates/hafenfuehrung"), { recursive: true });
// WHY: this package exists nowhere else, so preview and PDF only work when both look into the repository first
const local = join(dir, "packages/preview/nur-im-repo/1.0.0");
await Bun.write(
  join(local, "typst.toml"),
  '[package]\nname = "nur-im-repo"\nversion = "1.0.0"\nentrypoint = "lib.typ"\n',
);
await Bun.write(join(local, "lib.typ"), "");
const harbor = join(dir, "templates/hafenfuehrung/main.typ");
await Bun.write(harbor, `#import "@preview/nur-im-repo:1.0.0"\n${await Bun.file(harbor).text()}`);
await Bun.write(join(dir, "access.json"), JSON.stringify({ grants: { e2e: ["use", "edit"] } }));
const schemaPath = join(dir, "templates/rechnung/schema.json");
const schema = await Bun.file(schemaPath).json();
const alfresco = process.argv[3] === "alfresco";
const { kunde, rechnung } = schema.properties;
kunde.properties.name["x-dms-property"] = alfresco ? "nr:customer" : "correspondent";
kunde.properties.kundennummer["x-dms-property"] = alfresco ? "nr:customerNumber" : "Kundennummer";
rechnung.properties.nummer["x-dms-property"] = alfresco ? "nr:invoiceNumber" : "title";
rechnung.properties.datum["x-dms-property"] = alfresco ? "nr:invoiceDate" : "created";
rechnung.properties.kostenstelle["x-dms-property"] = alfresco ? "nr:costCenter" : "Kostenstelle";
await Bun.write(schemaPath, JSON.stringify(schema, null, 2));
if (!alfresco)
  await Bun.write(join(dir, "templates/rechnung/dms-bindings.json"), JSON.stringify(fakeBindings, null, 2));
const letterSchema = join(dir, "templates/brief/schema.json");
const letter = await Bun.file(letterSchema).json();
letter.properties = {
  versandart: { type: "string", title: "Versandart", enum: ["Post", "Kurier"] },
  ...letter.properties,
};
await Bun.write(letterSchema, JSON.stringify(letter));
const letters = join(dir, "templates/50/Übungen");
await mkdir(letters, { recursive: true });
await rename(join(dir, "templates/brief"), join(letters, "Geschäftsbrief"));
await $`git -C ${dir} add -A`;
await $`git -C ${dir} -c user.name=E2E -c user.email=e2e@neoreport.local commit --quiet -m ${"test: prepare template fixtures"}`;
