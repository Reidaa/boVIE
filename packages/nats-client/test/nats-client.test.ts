/** NATS behaviour against a real broker is in tests/nats-integration.test.ts, so those tests run one at a time. */
import { expect, test } from "vitest";
import { subject } from "../src/index.ts";

test("subjects carry the source and the schema version", () => {
  expect(subject("workday")).toBe("offers.workday.v1");
});
