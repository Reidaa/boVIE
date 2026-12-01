import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { boardsJsonSchema } from "../src/api.ts";

test("the committed JSON Schema matches the board schema", () => {
  // Regenerate it with `pnpm --filter @bovie/collector-workday schema`.
  const committed = JSON.parse(readFileSync(join(import.meta.dirname, "..", "boards.schema.json"), "utf8"));
  expect(committed).toEqual(boardsJsonSchema());
});

test("the JSON Schema describes a non-empty list of boards with a Workday URL", () => {
  const schema = boardsJsonSchema() as {
    type: string;
    minItems: number;
    items: { required: string[]; additionalProperties: boolean; properties: { url: { pattern: string } } };
  };
  expect(schema).toMatchObject({ type: "array", minItems: 1 });
  expect(schema.items.required).toEqual(["url", "company"]);
  expect(schema.items.additionalProperties).toBe(false);
  const url = new RegExp(schema.items.properties.url.pattern);
  expect(url.test("https://thales.wd3.myworkdayjobs.com/Careers")).toBe(true);
  expect(url.test("https://example.wd1.myworkdayjobs.com/en-US/Careers")).toBe(true);
  expect(url.test("https://example.wd1.myworkdayjobs.com/")).toBe(false);
  expect(url.test("http://example.wd1.myworkdayjobs.com/Careers")).toBe(false);
  expect(url.test("https://example.com/Careers")).toBe(false);
});
