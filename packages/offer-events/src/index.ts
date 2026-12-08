/**
 * The OfferEvent schema that every app exchanges over the `offers.*.v1` NATS subjects.
 *
 * Collectors build events with `createOfferEvent` and send `serializeOfferEvent(event)`.
 * Consumers read messages with `parseOfferEvent`. Field names are the wire names. One
 * difference: the wire offer repeats its primary place as `country` and `city`, for messages
 * sent before offers had several places; the parsed offer keeps it only in `locations[0]`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { v5 as uuidv5 } from "uuid";
import { z } from "zod";
import { ISO_COUNTRY_CODES, LEGACY_COUNTRY_NAMES } from "./country-data.ts";

export const EVENT_TYPES = ["discovered", "updated", "closed"] as const;
export const SOURCES = ["business_france", "workday"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type Source = (typeof SOURCES)[number];

// Changing this namespace changes every event ID and defeats republish deduplication.
export const EVENT_NAMESPACE = "a29ccd0b-e431-445f-8881-a6ad4aa872bf";

/** A string of `min` to `max` characters. Zod counts code points, so an emoji counts once. */
function text(min: number, max: number) {
  return z.string().min(min).max(max);
}

/**
 * The first `max` characters (code points) of `value`, the unit of the schema's limits.
 * Collectors and the sender use it to fit text into those limits and Discord's.
 */
export function truncate(value: string, max: number): string {
  return value.length <= max ? value : Array.from(value).slice(0, max).join("");
}

/** An http(s) URL with a host, stored in WHATWG normal form. */
const httpUrl = z
  .string()
  .max(2083)
  .transform((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: "custom", message: "Invalid URL" });
      return z.NEVER;
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
      context.addIssue({ code: "custom", message: "URL must use http or https and have a host" });
      return z.NEVER;
    }
    return url.href;
  });

/** A timezone-aware timestamp. Naive ISO strings are rejected. */
const awareDate = z.union([
  z.date(),
  z.iso.datetime({ offset: true, local: false }).transform((value) => new Date(value)),
]);

/** Upper case without accents or punctuation, so "États-Unis" and "ETATS-UNIS" compare equal. */
function foldName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z]+/g, " ")
    .trim();
}

const CODES_BY_NAME = new Map(Object.entries(LEGACY_COUNTRY_NAMES).map(([name, code]) => [foldName(name), code]));

/**
 * Every code that an offer may carry, sorted: the ISO codes, and two codes that ISO does not
 * assign but sources use: AN (Netherlands Antilles, withdrawn) and XK (Kosovo, user-assigned).
 * The stores' CHECK constraints accept these codes and "".
 */
export const COUNTRY_CODES: ReadonlySet<string> = new Set([...ISO_COUNTRY_CODES, "AN", "XK"].sort());

/**
 * The SQL condition of each store's CHECK constraint on stored payloads: the primary country and
 * the country of every place in `locations` are in COUNTRY_CODES, or "". It mirrors what the
 * parser writes, so a store holds only payloads that parse back to the same countries. `table`
 * and `column` name the jsonb column of the payload; the result qualifies it as drizzle-kit does
 * in migrations, so the constraint text stays the same.
 */
export function payloadCountriesCheck({ table, column }: { table: string; column: string }): string {
  assert.match(table, /^[a-z_]+$/, "table must be a lower-case SQL identifier");
  assert.match(column, /^[a-z_]+$/, "column must be a lower-case SQL identifier");
  const payload = `"${table}"."${column}"`;
  const known = `'${JSON.stringify(["", ...COUNTRY_CODES])}'::jsonb`;
  const placeCountries = `jsonb_path_query_array(${payload}, '$.offer.locations[*].country')`;
  return (
    `(jsonb_build_array(${payload}->'offer'->'country') || ${placeCountries}) <@ ${known}` +
    ` AND jsonb_array_length(${placeCountries}) = ` +
    `jsonb_array_length(COALESCE(${payload}->'offer'->'locations', '[]'::jsonb))`
  );
}

/**
 * The country code of `value`, or "" when it names no known country. `value` is a code in any
 * case, or a name in LEGACY_COUNTRY_NAMES: messages sent before collectors sent codes still
 * carry those names. A known code is in COUNTRY_CODES, so "XX" is unknown.
 * The schema applies it to every country; collectors use it to check a code from a source.
 */
export function countryCode(value: string): string {
  const trimmed = value.trim();
  if (/^[A-Za-z]{2}$/.test(trimmed)) {
    const code = trimmed.toUpperCase();
    return COUNTRY_CODES.has(code) ? code : "";
  }
  return CODES_BY_NAME.get(foldName(trimmed)) ?? "";
}

const FRENCH_COUNTRY_NAMES = new Intl.DisplayNames(["fr"], { type: "region" });

/** Names that ICU gets wrong: it names AN, withdrawn in 2010, after Curaçao, one of its islands. */
const FRENCH_NAME_OVERRIDES: Record<string, string> = { AN: "Antilles néerlandaises" };

/** The French name of the country with code `code`, for display; "" for an unknown country. */
export function countryName(code: string): string {
  if (!COUNTRY_CODES.has(code)) {
    return "";
  }
  return FRENCH_NAME_OVERRIDES[code] ?? FRENCH_COUNTRY_NAMES.of(code) ?? code;
}

/**
 * `value` with its spaces collapsed. "N/A" becomes "", the value for an unknown city. The schema
 * applies it to `city`; collectors also use it for the city in their display fields.
 */
export function cleanCity(value: string): string {
  const city = value.replace(/\s+/g, " ").trim();
  return city === "N/A" ? "" : city;
}

/**
 * `value` in lower case with a capital at the start of each word, a word starting after a space,
 * an apostrophe, "-", "(", "/" or ".": "SAINT-DENIS" gives "Saint-Denis", "WASHINGTON D.C." gives
 * "Washington D.C.".
 */
export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .replace(/(^|[\s'’(/.-])(\p{L})/gu, (_, separator, letter) => separator + letter.toUpperCase());
}

const displayField = z.object({
  name: text(1, 256),
  value: text(1, 1024),
  inline: z.boolean().default(true),
});

/** One place of an offer: an ISO 3166-1 alpha-2 country, or "" when unknown, and a city or "". */
const location = z.object({
  country: z.string().transform(countryCode),
  city: z.string().transform(cleanCity),
});

const offerDetails = z
  .object({
    title: text(1, 256),
    organization: z.string(),
    /** The primary location's country: an ISO 3166-1 alpha-2 code, or "" when unknown. */
    country: z.string().transform(countryCode),
    /** The primary location's city, or "" when the source gives none. */
    city: z.string().transform(cleanCity),
    url: httpUrl,
    fields: z.array(displayField).max(25).default([]),
    /**
     * Every place of the offer, the primary one first. Messages without it, such as those sent
     * before offers had several places, get the primary location alone.
     */
    locations: z.array(location).optional(),
  })
  // The wire keeps `country` and `city` beside `locations` for messages sent before offers had
  // several places. The parsed offer keeps the primary place in one spot only: `locations[0]`.
  .transform(({ country, city, locations, ...offer }, context) => {
    const primary = locations?.[0] ?? { country, city };
    if (primary.country !== country || primary.city !== city) {
      context.addIssue({ code: "custom", message: "The first location must be the primary country and city" });
      return z.NEVER;
    }
    const places: [Location, ...Location[]] = [primary, ...(locations?.slice(1) ?? [])];
    return { ...offer, locations: places };
  });

export type DisplayField = z.output<typeof displayField>;
export type OfferDetails = z.output<typeof offerDetails>;
export type Location = z.output<typeof location>;

/**
 * Every place in `locations` as "city, country" with the French country name, joined by " · ";
 * "" when no place is known. The "Lieu" field of Workday and of Discord cards without fields.
 */
export function placesText(locations: readonly Location[]): string {
  return locations
    .map((place) => [place.city, countryName(place.country)].filter(Boolean).join(", "))
    .filter(Boolean)
    .join(" · ");
}

/**
 * The offer content as a plain object in a fixed field order, so its JSON and hash are stable.
 * `country` and `city` repeat the primary place. `locations` appears only when the offer has
 * extra places: an offer with one place keeps the JSON, and so the hash and the `updated` event
 * IDs, that it had before offers had several places.
 */
function offerPayload(offer: OfferDetails) {
  const [primary] = offer.locations;
  return {
    title: offer.title,
    organization: offer.organization,
    country: primary.country,
    city: primary.city,
    url: offer.url,
    fields: offer.fields.map(({ name, value, inline }) => ({ name, value, inline })),
    ...(offer.locations.length > 1 && { locations: offer.locations.map(({ country, city }) => ({ country, city })) }),
  };
}

/** SHA-256 of the offer content. Update events and the collectors' offers table use it. */
export function contentHash(offer: OfferDetails): string {
  return createHash("sha256")
    .update(JSON.stringify(offerPayload(offer)))
    .digest("hex");
}

/** Republishing the same change yields the same ID, so consumers can drop it. */
export function stableEventId(event: {
  source: Source;
  source_offer_id: string;
  type: EventType;
  offer: OfferDetails;
}): string {
  let identity = `${event.source}:${event.source_offer_id}:${event.type}`;
  if (event.type === "updated") {
    identity += `:${contentHash(event.offer)}`;
  }
  return uuidv5(identity, EVENT_NAMESPACE);
}

const offerEvent = z
  .strictObject({
    version: z.literal(1).default(1),
    type: z.enum(EVENT_TYPES),
    source: z.enum(SOURCES),
    source_offer_id: text(1, 255).refine((value) => value === value.trim(), {
      message: "Source identity cannot have surrounding whitespace",
    }),
    offer: offerDetails,
    event_id: z.uuid().optional(),
    observed_at: awareDate.optional(),
  })
  .transform((event) => ({
    ...event,
    event_id: event.event_id ?? stableEventId(event),
    observed_at: event.observed_at ?? new Date(),
  }));

/** The fields a caller passes to `createOfferEvent`. `event_id` and `observed_at` are optional. */
export type OfferEventInput = z.input<typeof offerEvent>;
export type OfferEvent = z.output<typeof offerEvent>;

/** Validate `input` and fill the derived event ID and the observation time. Throws a ZodError. */
export function createOfferEvent(input: OfferEventInput): OfferEvent {
  return offerEvent.parse(input);
}

/** Parse and validate one published message. Throws on invalid JSON or an invalid event. */
export function parseOfferEvent(data: string | Uint8Array): OfferEvent {
  const json = typeof data === "string" ? data : new TextDecoder().decode(data);
  return offerEvent.parse(JSON.parse(json));
}

/** The event as a plain JSON object, as it is published and stored in the databases. */
export function toPayload(event: OfferEvent) {
  return {
    version: event.version,
    type: event.type,
    source: event.source,
    source_offer_id: event.source_offer_id,
    offer: offerPayload(event.offer),
    event_id: event.event_id,
    observed_at: event.observed_at.toISOString(),
  };
}

export type OfferPayload = ReturnType<typeof toPayload>;

/** The message body that collectors publish. */
export function serializeOfferEvent(event: OfferEvent): string {
  return JSON.stringify(toPayload(event));
}
