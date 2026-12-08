/**
 * Lookups in the Business France country list. The CLI and `config.ts` use them to turn
 * country and zone names into the country IDs that a search sends.
 */
import { COUNTRIES } from "./country-data.ts";
import { ZONES } from "./geozone.ts";

/** The IDs of the countries in geographic zone `zoneId`. */
export function getCountriesIdByGeographicZone(zoneId: number | string): string[] {
  const zone = String(zoneId);
  return [...(ZONES.find((candidate) => candidate.geographicZoneId === zone)?.countryIds ?? [])];
}

/** The country names, in the API's upper case. */
export function getCountryNames(): string[] {
  return COUNTRIES.map((country) => country.countryNameEn);
}

export function getCountryIds(): string[] {
  return COUNTRIES.map((country) => country.countryId);
}

/** The ID of the country named `name` (case-insensitive), or null. */
export function getCountryCodeFromName(name: string): string | null {
  const lower = name.toLowerCase();
  return COUNTRIES.find((country) => country.countryNameEn.toLowerCase() === lower)?.countryId ?? null;
}
