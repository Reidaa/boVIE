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
function locationCity(location: string | null, code: string): string {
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
interface PrimaryLocation {
  primary: string;
  countryFirst: boolean;
}

/**
 * What a location says about its country: it names the country `code`; it names none, so the
 * place is in the job's primary country ("Paris", "Nashville, TN" on a US job); or a part may
 * name a US state or a country and nothing tells which ("Atlanta, Georgia" on a French job).
 */
type PlaceCountry = { kind: "country"; code: string } | { kind: "none" } | { kind: "ambiguous" };

const NONE: PlaceCountry = { kind: "none" };
const AMBIGUOUS: PlaceCountry = { kind: "ambiguous" };

/**
 * What `part`, at the first or the last position of a location, says about its country, or
 * undefined when it is not a country or a US state. A part that is both a US state and a country
 * name or code is read as a state on a US job, except a leading code on a country-first board. A
 * job in another known country reads it as a country at the first position only.
 */
function partCountry(
  part: string,
  position: "first" | "last",
  { primary, countryFirst }: PrimaryLocation,
): PlaceCountry | undefined {
  const code = LOCATION_CODES.has(part) ? part : CODES_BY_COUNTRY_NAME.get(nameKey(part));
  const named: PlaceCountry | undefined = code === undefined ? undefined : { kind: "country", code };
  if (!isUSState(part)) {
    return named;
  }
  if (!named) {
    return NONE;
  }
  if (position === "first" && ((countryFirst && part === code) || (primary !== "US" && primary !== ""))) {
    return named;
  }
  return primary === "US" ? NONE : AMBIGUOUS;
}

/**
 * What a Workday `location` says about its country. A location has its country first ("Israel,
 * Yokneam", "Australia, WA, Perth") or last ("Salvador, Brazil", "Lebanon, NH, United States"),
 * and regions in between. So the last part decides first, then the first part (see
 * `partCountry`). A location that neither part decides names no country.
 */
function locationCountry(location: string | null, primaryLocation: PrimaryLocation): PlaceCountry {
  const [first, ...rest] = locationParts(location);
  const last = rest.at(-1);
  return (
    (last === undefined ? undefined : partCountry(last, "last", primaryLocation)) ??
    (first === undefined ? undefined : partCountry(first, "first", primaryLocation)) ??
    NONE
  );
}

/** The job's country and places, and the additional locations whose country is unknown. */
export interface JobPlaces {
  /**
   * Every place, the primary one first. The primary country is an ISO code, or "" when unknown.
   * Places with the same country and city appear once.
   */
  locations: [Location, ...Location[]];
  /** Additional locations that may name a US state or a country. Their places have country "". */
  ambiguous: string[];
}

/**
 * The job's places. The primary country is Workday's `alpha2Code`, or, when that is absent or
 * unknown, a country named in `job.location`. Workday gives a country code for the primary
 * location only, so each additional location takes the country it names, or else the primary one.
 */
export function jobPlaces(
  job: Pick<JobDetail, "jobRequisitionLocation" | "location" | "additionalLocations">,
): JobPlaces {
  const country = countryCode(job.jobRequisitionLocation?.country?.alpha2Code ?? "") || namedCountry(job.location);
  const primaryLocation = { primary: country, countryFirst: locationParts(job.location)[0] === country };
  const primary = { country, city: locationCity(job.location, country) };
  const others: Location[] = [];
  const ambiguous: string[] = [];
  for (const location of job.additionalLocations) {
    const named = locationCountry(location, primaryLocation);
    if (named.kind === "ambiguous") {
      ambiguous.push(location);
    }
    const code = named.kind === "country" ? named.code : named.kind === "none" ? country : "";
    others.push({ country: code, city: locationCity(location, code) });
  }
  const key = (place: Location) => `${place.country}\n${place.city}`;
  const seen = new Set([key(primary)]);
  const extra = others.filter((place) => !seen.has(key(place)) && seen.add(key(place)));
  return { locations: [primary, ...extra], ambiguous };
}

/** The country that the primary `location` names, read without a known country; "" if none. */
function namedCountry(location: string | null): string {
  const named = locationCountry(location, { primary: "", countryFirst: false });
  return named.kind === "country" ? named.code : "";
}
