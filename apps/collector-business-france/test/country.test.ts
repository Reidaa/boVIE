import { countryCode } from "@bovie/offer-events";
import { expect, test } from "vitest";
import { COUNTRY_IDS } from "../src/country.ts";
import { ZONES } from "../src/geozone.ts";

test("every Business France country is in exactly one geographic zone", () => {
  const zoned = ZONES.flatMap((zone) => zone.countryIds);
  expect(zoned.sort()).toEqual([...COUNTRY_IDS.values()].sort());
});

test("the OfferEvent schema keeps every Business France country code", () => {
  const dropped = [...COUNTRY_IDS.values()].filter((id) => countryCode(id) !== id);
  expect(dropped).toEqual([]);
});
