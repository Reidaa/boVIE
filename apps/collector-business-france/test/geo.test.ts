import { expect, test } from "vitest";
import { getZoneIdFromName, getZoneNames } from "../src/geozone.ts";

test("get zone names", () => {
  const expected = [
    "afrique du nord",
    "afrique subsaharienne",
    "amerique du nord",
    "amerique latine",
    "asie et pacifique",
    "europe occidentale",
    "europe centrale et orientale",
    "proche et moyen orient",
  ];
  expect(getZoneNames().sort()).toEqual(expected.sort());
});

test("get zone id from name", () => {
  expect(getZoneIdFromName("afrique du nord")).toBe("7");
});

test("get zone id from name in mixed case", () => {
  expect(getZoneIdFromName("EUROPE OCCIDenTALE")).toBe("5");
});
