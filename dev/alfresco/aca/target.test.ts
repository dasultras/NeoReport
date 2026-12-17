import { expect, test } from "bun:test";
import { target } from "./target";

const id = "2876030f-b98a-43d2-8e06-d9f1fb24288c";
const folder = { id, isFolder: true, allowableOperations: ["create"] };
const report = { id, isFile: true, aspectNames: ["nr:managed"], allowableOperations: ["update"] };

test("creates in a writable folder", () => {
  expect(target(folder)).toBe(`/?alfrescoFolder=${id}`);
  expect(target({ ...folder, allowableOperations: ["update"] })).toBeUndefined();
});

test("only opens editable NeoReport files", () => {
  expect(target(report)).toBe(`/alfresco/${id}`);
  expect(target({ ...report, aspectNames: [] })).toBeUndefined();
  expect(target({ ...report, allowableOperations: ["create"] })).toBeUndefined();
  expect(target({ ...report, isLocked: true })).toBeUndefined();
});

test("ignores missing and malformed nodes", () => {
  expect(target(undefined)).toBeUndefined();
  expect(target({ ...folder, id: "-my-" })).toBeUndefined();
  expect(target({ ...report, id: "../invalid" })).toBeUndefined();
});
