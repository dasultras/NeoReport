import { expect, test } from "bun:test";
import { returnUrl } from "./return-url";

const base = "https://dms.example/berichte/";

test("returns to app pages with their query after sign-in", () => {
  expect(returnUrl("/berichte/vorlagen/demo/rechnung?dmsObjectId=42&schritt=2", base)).toBe(
    "https://dms.example/berichte/vorlagen/demo/rechnung?dmsObjectId=42&schritt=2",
  );
  expect(returnUrl(null, base)).toBe(base);
});

test.each([
  "https://evil.example/berichte/",
  "//evil.example/berichte/",
  "/\\evil.example/berichte/",
  "\t//evil.example/berichte/",
  "https://dms.example@evil.example/berichte/",
  "https://dms.example.evil.example/berichte/",
  "http://dms.example/berichte/",
  "javascript:alert(1)",
  "blob:https://dms.example/berichte/",
  "https://",
  "/andere-app/",
  "/berichte/../andere-app/",
  "/berichte-kopie/",
])("falls back to the start page for %j", (target) => {
  expect(returnUrl(target, base)).toBe(base);
});
