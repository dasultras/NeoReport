import { expect, test } from "bun:test";
import { formatFileSize } from "./format";

test("shows at least 1 kB for small files", () => {
  expect(formatFileSize(150)).toBe("1 kB");
  expect(formatFileSize(37_400)).toBe("37 kB");
});
