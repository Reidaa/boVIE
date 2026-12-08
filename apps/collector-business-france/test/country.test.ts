import { countryCode } from "@bovie/offer-events";
import { expect, test } from "vitest";
import { getCountriesIdByGeographicZone, getCountryIds } from "../src/country.ts";
import { getZoneIdFromName, ZONES } from "../src/geozone.ts";

test("get countries by geographic zone from id", () => {
  expect(getCountriesIdByGeographicZone(2).sort()).toEqual(["US", "CA", "BS"].sort());
});

test("get countries by geographic zone from value", () => {
  const zoneId = getZoneIdFromName("Amerique du Nord");
  expect(zoneId).not.toBeNull();
  expect(getCountriesIdByGeographicZone(zoneId!).sort()).toEqual(["US", "CA", "BS"].sort());
});

test("every Business France country is in exactly one geographic zone", () => {
  const zoned = ZONES.flatMap((zone) => zone.countryIds);
  expect(zoned.sort()).toEqual(getCountryIds().sort());
});

test("the OfferEvent schema keeps every Business France country code", () => {
  const dropped = getCountryIds().filter((id) => countryCode(id) !== id);
  expect(dropped).toEqual([]);
});
