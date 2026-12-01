import { expect, test } from "vitest";

test("the collector store's tests run on Bun, like the collectors that use it", () => {
  expect(process.versions.bun).toBeDefined();
});
