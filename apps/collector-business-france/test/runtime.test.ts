import { expect, test } from "vitest";

test("the collector's tests run on Bun, like the collector", () => {
  expect(process.versions.bun).toBeDefined();
});
