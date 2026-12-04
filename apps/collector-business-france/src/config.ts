/**
 * Turn the CLI's zone, country and specialization names into the IDs that a search sends.
 * The CLI calls `configFromParams` once per run.
 */
import { z } from "zod";
import { getCountriesIdByGeographicZone, getCountryCodeFromName, getCountryIds } from "./country.ts";
import { getZoneIdFromName, getZoneNames } from "./geozone.ts";
import { getSpecializationIdFromName, getSpecializationNames } from "./specialization.ts";

const searchConfigSchema = z.object({
  limit: z.int().positive(),
  countries: z.array(z.string()).default([]),
  specializations: z.array(z.string()).default([]),
});

export type SearchConfig = z.output<typeof searchConfigSchema>;

export interface Config {
  search: SearchConfig;
}

export interface SearchNames {
  limit: number;
  regions: Iterable<string>;
  specializations: Iterable<string>;
  countries: Iterable<string>;
}

/**
 * Resolve the names to sorted IDs. A region adds all of its countries. Throws an Error for an
 * unknown name and a ZodError for a limit below 1.
 */
export function parseSearch({ limit, regions, specializations, countries }: SearchNames): SearchConfig {
  const specializationIds = new Set<string>();
  const countryIds = new Set<string>();

  for (const specialization of specializations) {
    if (!getSpecializationNames().includes(specialization.toLowerCase())) {
      throw new Error(`Invalid specialization: ${specialization}`);
    }
    const id = getSpecializationIdFromName(specialization);
    if (id === null) {
      throw new Error(`Invalid specialization: ${specialization}`);
    }
    specializationIds.add(id);
  }

  for (const region of regions) {
    if (!getZoneNames().includes(region.toLowerCase())) {
      throw new Error(`Invalid geographic zone: ${region}`);
    }
    const zoneId = getZoneIdFromName(region);
    if (zoneId === null) {
      throw new Error(`Invalid geographic zone: ${region}`);
    }
    for (const countryId of getCountriesIdByGeographicZone(zoneId)) {
      if (!getCountryIds().includes(countryId)) {
        throw new Error(`Invalid country from preset: ${countryId}`);
      }
      countryIds.add(countryId);
    }
  }

  for (const country of countries) {
    const id = getCountryCodeFromName(country);
    if (id === null) {
      throw new Error(`Invalid country: ${country}`);
    }
    countryIds.add(id);
  }

  // Sorted, not insertion order, so the same search always gives the same checkpoint key.
  return searchConfigSchema.parse({
    limit,
    specializations: [...specializationIds].sort(),
    countries: [...countryIds].sort(),
  });
}

/** The run's config. The CLI calls it with the names from its options. */
export function configFromParams(names: SearchNames): Config {
  return { search: parseSearch(names) };
}
