/**
 * The Business France offer fields that the collector reads. `parseJob` validates an offer's
 * details response; the API's other fields are dropped, so their changes cannot fail a run.
 */
import { COUNTRIES, cleanCity } from "@bovie/offer-events";
import { z } from "zod";
import { specializationSchema } from "./specialization.ts";

const BUSINESS_FRANCE_HOSTS = new Set([
  "businessfrance.fr",
  "mon-vie-via.businessfrance.fr",
  "api-mon-vie-via.businessfrance.fr",
  "civiweb-api-prd.azurewebsites.net",
]);

const text = z.string().transform((value) => value.trim());
const optionalText = text.nullable();

/** Drop the civility from a contact name. A missing name becomes "X", an empty one "XXX". */
function sanitizeContactName(value: string | null): string {
  if (value === null) {
    return "X";
  }
  const name = value.replace("Monsieur", "").replace("Madame", "").trim();
  return name === "" ? "XXX" : name;
}

const jobSchema = z.object({
  activitySectorN1: optionalText,
  cityAffectation: text,
  cityName: optionalText,
  contactEmail: optionalText,
  contactName: optionalText.transform(sanitizeContactName),
  /** The ISO 3166-1 alpha-2 code of the offer's country. */
  countryId: optionalText.default(null),
  creationDate: text,
  id: z.int(),
  indemnite: z.number(),
  missionDuration: z.int(),
  missionEndDate: text,
  missionStartDate: text,
  missionTitle: text,
  organizationName: text,
  specializations: z.array(specializationSchema).nullable(),
  contactURL: optionalText.default(null),
});

export type Job = z.output<typeof jobSchema>;

/** Validate an offer's details response. Throws a ZodError. */
export function parseJob(data: unknown): Job {
  return jobSchema.parse(data);
}

/**
 * The offer's ISO country code, or "" when Business France sends no known country. The
 * publisher logs a warning for every offer published with an unknown country.
 */
export function jobCountry(job: Pick<Job, "countryId">): string {
  return COUNTRIES.some((country) => country.countryId === job.countryId) ? (job.countryId as string) : "";
}

/**
 * The offer's city, cleaned. Business France writes most cities in capitals, some with a region
 * suffix ("DALLAS  -TX-"): the suffix is dropped and capitals become title case ("Dallas").
 */
export function jobCity(job: Pick<Job, "cityName" | "cityAffectation">): string {
  const city = cleanCity((job.cityName || job.cityAffectation).replace(/\s+-[A-Z]{2}-?$/, ""));
  if (city !== city.toUpperCase()) {
    return city;
  }
  return city.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, separator, letter) => separator + letter.toUpperCase());
}

/** The offer's contact URL when it points outside Business France, else null. */
export function externalApplicationUrl(job: Pick<Job, "contactURL">): string | null {
  if (!job.contactURL) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(job.contactURL);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    return null;
  }
  if (BUSINESS_FRANCE_HOSTS.has(url.hostname.replace(/^www\./, ""))) {
    return null;
  }
  return job.contactURL;
}
