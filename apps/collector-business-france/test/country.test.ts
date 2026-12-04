import { expect, test } from "vitest";
import { getCountriesIdByGeographicZone } from "../src/country.ts";
import { getZoneIdFromName } from "../src/geozone.ts";

test("get countries by geographic zone from id", () => {
  expect(getCountriesIdByGeographicZone(2).sort()).toEqual(["US", "CA", "BS"].sort());
});

test("get countries by geographic zone from value", () => {
  const zoneId = getZoneIdFromName("Amerique du Nord");
  expect(zoneId).not.toBeNull();
  expect(getCountriesIdByGeographicZone(zoneId!).sort()).toEqual(["US", "CA", "BS"].sort());
});
