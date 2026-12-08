/**
 * Lookups in the Business France country list. The CLI uses them to turn country and zone
 * names into the country IDs that a search sends.
 */
import { COUNTRIES } from "./country-data.ts";
import { ZONES } from "./geozone.ts";

/** Country IDs by lower-case name. The keys are the `--country` choices. */
export const COUNTRY_IDS: ReadonlyMap<string, string> = new Map(
  COUNTRIES.map((country) => [country.countryNameEn.toLowerCase(), country.countryId]),
);

/** The IDs of the countries in the zones `zoneIds`. */
export function countriesInZones(zoneIds: Iterable<string>): string[] {
  const zones = new Set(zoneIds);
  return ZONES.filter((zone) => zones.has(zone.geographicZoneId)).flatMap((zone) => zone.countryIds);
}
