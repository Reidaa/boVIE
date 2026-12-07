/**
 * Turn Workday location strings into standardized ISO country codes and cleaned cities.
 *
 * Workday gives a structured country code for the primary location only, and free-text strings
 * ("US, CA, Santa Clara", "France, Remote", "Atlanta, Georgia") for the primary and additional
 * locations.
 */
import { COUNTRY_CODES, cleanCity, countryCode, countryName, type Location, titleCase } from "@bovie/offer-events";
import type { JobDetail } from "./api.ts";

/** The US states and DC, with their postal codes. Boards spell some out ("Atlanta, Georgia"). */
const US_STATES: Readonly<Record<string, string>> = {
  Alabama: "AL",
  Alaska: "AK",
  Arizona: "AZ",
  Arkansas: "AR",
  California: "CA",
  Colorado: "CO",
  Connecticut: "CT",
  Delaware: "DE",
  "District of Columbia": "DC",
  Florida: "FL",
  Georgia: "GA",
  Hawaii: "HI",
  Idaho: "ID",
  Illinois: "IL",
  Indiana: "IN",
  Iowa: "IA",
  Kansas: "KS",
  Kentucky: "KY",
  Louisiana: "LA",
  Maine: "ME",
  Maryland: "MD",
  Massachusetts: "MA",
  Michigan: "MI",
  Minnesota: "MN",
  Mississippi: "MS",
  Missouri: "MO",
  Montana: "MT",
  Nebraska: "NE",
  Nevada: "NV",
  "New Hampshire": "NH",
  "New Jersey": "NJ",
  "New Mexico": "NM",
  "New York": "NY",
  "North Carolina": "NC",
  "North Dakota": "ND",
  Ohio: "OH",
  Oklahoma: "OK",
  Oregon: "OR",
  Pennsylvania: "PA",
  "Rhode Island": "RI",
  "South Carolina": "SC",
  "South Dakota": "SD",
  Tennessee: "TN",
  Texas: "TX",
  Utah: "UT",
  Vermont: "VT",
  Virginia: "VA",
  Washington: "WA",
  "West Virginia": "WV",
  Wisconsin: "WI",
  Wyoming: "WY",
};
const US_STATE_NAMES = new Set(Object.keys(US_STATES).map((name) => name.toLowerCase()));
const US_STATE_CODES = new Set(Object.values(US_STATES));

/** A part written as a two-letter code ("CA", "FR"), of a country or a region. */
const TWO_LETTER_CODE = /^[A-Z]{2}$/;

/**
 * Whether `part` is the name of a region of `country`. Only the US states are known. In an
 * unknown country (""), a US state name is a region too ("Atlanta, Georgia").
 */
function isRegionName(part: string, country: string): boolean {
  return (country === "US" || country === "") && US_STATE_NAMES.has(part.toLowerCase());
}

/** Whether `part` is the name or the postal code of a US state. */
function isUSState(part: string): boolean {
  return US_STATE_CODES.has(part) || US_STATE_NAMES.has(part.toLowerCase());
}

/** Countries whose name is also their city, so dropping the country name must not blank the city. */
const CITY_STATES: ReadonlySet<string> = new Set(["HK", "LU", "MC", "SG", "SM", "VA"]);

/** The codes a location may name: every COUNTRY_CODES entry except withdrawn AN. */
const LOCATION_CODES = new Set([...COUNTRY_CODES].filter((code) => code !== "AN"));

/** Names that boards write and that are not the English or French name of the country. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  USA: "US",
  "United States of America": "US",
  "Great Britain": "GB",
  "Czech Republic": "CZ",
  Turkey: "TR",
  Korea: "KR",
  "Republic of Korea": "KR",
  Macau: "MO",
};

const ENGLISH_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
const ENGLISH_SHORT_NAMES = new Intl.DisplayNames(["en"], { type: "region", style: "short" });

/** The form in which country names compare: lower case, without a leading "the". */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/^the\s+/, "");
}

/**
 * ISO codes by `nameKey` of each name of a country: its English name, long ("United Kingdom")
 * and short ("UK"), its French name ("Royaume-Uni") and its COUNTRY_ALIASES.
 */
const CODES_BY_COUNTRY_NAME = new Map(
  [
    ...[...LOCATION_CODES].flatMap((code) =>
      [ENGLISH_NAMES.of(code), ENGLISH_SHORT_NAMES.of(code), countryName(code)].map(
        (name) => [name ?? code, code] as const,
      ),
    ),
    ...Object.entries(COUNTRY_ALIASES),
  ].map(([name, code]) => [nameKey(name), code] as const),
);

/** Whether `part` is the code or a name of the country `code`. */
function namesCountry(part: string, code: string): boolean {
  return code !== "" && (part === code || CODES_BY_COUNTRY_NAME.get(nameKey(part)) === code);
}

/** All-caps city names in title case; short abbreviations like "NYC" stay. */
function titleCasePart(part: string): string {
  return part.length <= 3 || part !== part.toUpperCase() ? part : titleCase(part);
}

/** The trimmed, non-empty comma-separated parts of a Workday `location`. */
function locationParts(location: string | null): string[] {
  return (location ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * The city of a Workday `location` in the country `code`. Boards add the country and the region
 * in their own order ("US, CA, Santa Clara", "Israel, Yokneam", "Seattle, WA", "Atlanta, Georgia"),
 * so the parts that name `code`, are a two-letter code, name a region of `code` or say "Remote"
 * are dropped. When `code` is "", a US state name is dropped as a region. Short abbreviations ("NYC") stay, longer all-caps names become title case.
 * When every part is dropped, a name stays as the city when it is the first part and a region
 * ("New York, New York", "Washington") or written twice ("Panama, Panama"), or when `code` is a
 * city-state ("Singapore").
 */
export function locationCity(location: string | null, code: string): string {
  const parts = locationParts(location);
  const isRemote = (part: string) => part.toLowerCase() === "remote";
  let city = parts.filter(
    (part) => !isRemote(part) && !TWO_LETTER_CODE.test(part) && !namesCountry(part, code) && !isRegionName(part, code),
  );
  const name = parts.find((part) => !isRemote(part) && !TWO_LETTER_CODE.test(part));
  if (city.length === 0 && name) {
    const written = parts.filter((part) => part.toLowerCase() === name.toLowerCase()).length;
    const cityPosition = name === parts[0] && (isRegionName(name, code) || written > 1);
    if (cityPosition || CITY_STATES.has(code)) {
      city = [name];
    }
  }
  return cleanCity(city.map(titleCasePart).join(", "));
}

/**
 * What the job's primary location tells about its other locations. `primary` is the job's
 * country, "" when unknown. `countryFirst` tells whether the primary location starts with its
 * country code ("US, CA, Santa Clara"), so that a leading code names a country, not a state.
 */
export interface PrimaryLocation {
  primary: string;
  countryFirst: boolean;
}

/**
 * The country that `part` names, at the first or the last position of a location: an ISO code,
 * null for a US state that names no country (the location is then in the primary country), "" for
 * a part that names a US state or a country with nothing to tell which, and undefined for any
 * other part. A US job reads such a part as a state, except a leading code on a country-first
 * board. A job in another known country reads it as a country at the first position only.
 */
function partCountry(
  part: string,
  position: "first" | "last",
  { primary, countryFirst }: PrimaryLocation,
): string | null | undefined {
  const country = LOCATION_CODES.has(part) ? part : CODES_BY_COUNTRY_NAME.get(nameKey(part));
  if (!isUSState(part)) {
    return country;
  }
  if (!country) {
    return null;
  }
  if (position === "first" && ((countryFirst && part === country) || (primary !== "US" && primary !== ""))) {
    return country;
  }
  return primary === "US" ? null : "";
}

/**
 * The country that a Workday `location` names, "" when a part may name a US state or a country
 * and nothing tells which ("Atlanta, Georgia" on a French job), or null when it names no country
 * ("Paris", "Nashville, TN"). A location has its country first ("Israel, Yokneam",
 * "Australia, WA, Perth") or last ("Salvador, Brazil", "Lebanon, NH, United States"), and regions
 * in between. So the last part decides first, then the first part (see `partCountry`): a country
 * name or code names the country, and a US state names none ("Lebanon, NH" on a US job).
 * `jobLocations` reads additional locations with it; `primaryCountry` reads the primary one when
 * Workday gives no country code.
 */
export function locationCountry(location: string, primaryLocation: PrimaryLocation): string | null {
  const [first, ...rest] = locationParts(location);
  const last = rest.at(-1);
  const country = last === undefined ? undefined : partCountry(last, "last", primaryLocation);
  if (country !== undefined || first === undefined) {
    return country ?? null;
  }
  return partCountry(first, "first", primaryLocation) ?? null;
}

/**
 * The job's primary ISO country code, falling back to a country named in `job.location` when
 * `alpha2Code` is absent or unknown. Returns "" when neither names a known country, or when the
 * location may name a US state or a country ("CA, Santa Clara").
 */
export function primaryCountry(job: Pick<JobDetail, "jobRequisitionLocation" | "location">): string {
  return (
    countryCode(job.jobRequisitionLocation?.country?.alpha2Code ?? "") ||
    (job.location ? (locationCountry(job.location, { primary: "", countryFirst: false }) ?? "") : "")
  );
}

function primaryLocationOf(job: Pick<JobDetail, "location">, country: string): PrimaryLocation {
  return { primary: country, countryFirst: locationParts(job.location)[0] === country };
}

/**
 * The additional locations of the job whose country `jobLocations` leaves unknown, because a part
 * may name a US state or a country ("Nashville, TN" on a French job). `country` is the job's
 * primary country. The collector logs them.
 */
export function ambiguousLocations(
  job: Pick<JobDetail, "location" | "additionalLocations">,
  country: string,
): string[] {
  const primaryLocation = primaryLocationOf(job, country);
  return job.additionalLocations.filter((location) => locationCountry(location, primaryLocation) === "");
}

/**
 * The job's places, the primary one first. Workday gives a country code for the primary
 * location only, so each additional location takes the country it names, or else the primary
 * one. Places with the same country and city appear once.
 */
export function jobLocations(job: Pick<JobDetail, "location" | "additionalLocations">, country: string): Location[] {
  const primaryLocation = primaryLocationOf(job, country);
  const places = [{ country, city: locationCity(job.location, country) }];
  for (const location of job.additionalLocations) {
    const code = locationCountry(location, primaryLocation) ?? country;
    places.push({ country: code, city: locationCity(location, code) });
  }
  const seen = new Set<string>();
  return places.filter((place) => {
    const key = `${place.country}\n${place.city}`;
    return !seen.has(key) && seen.add(key);
  });
}
