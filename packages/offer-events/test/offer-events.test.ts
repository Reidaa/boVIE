/**
 * Messages already in the OFFERS stream must stay readable under `offers.*.v1`.
 *
 * The samples in `contracts/offer_event_v1/` are frozen copies of published messages. Never
 * regenerate them to make this test pass: a change that breaks them needs a new subject
 * version (see docs/adr/0001).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  COUNTRY_CODES,
  contentHash,
  countryName,
  createOfferEvent,
  type OfferEventInput,
  parseOfferEvent,
  payloadCountriesCheck,
  serializeOfferEvent,
  titleCase,
  toPayload,
  truncate,
} from "../src/index.ts";

const CONTRACTS = join(import.meta.dirname, "contracts", "offer_event_v1");
const SAMPLES = readdirSync(CONTRACTS)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => ({ name: name.replace(/\.json$/, ""), text: readFileSync(join(CONTRACTS, name), "utf8") }));

describe.each(SAMPLES)("contract sample $name", ({ name, text }) => {
  test("still parses", () => {
    expect(() => parseOfferEvent(text)).not.toThrow();
  });

  test("derives its stored event ID", () => {
    // Consumers drop republished events by ID; a new ID turns a replay into a duplicate.
    const { event_id: storedId, ...stored } = JSON.parse(text);
    expect(createOfferEvent(stored).event_id).toBe(storedId);
  });
});

test("samples cover every event type", () => {
  expect(new Set(SAMPLES.map(({ text }) => JSON.parse(text).type))).toEqual(
    new Set(["discovered", "updated", "closed"]),
  );
});

function event(offerId = "ABC", changes: Partial<OfferEventInput> = {}) {
  return createOfferEvent({
    type: "discovered",
    source: "business_france",
    source_offer_id: offerId,
    observed_at: new Date(),
    offer: {
      title: "Engineer",
      organization: "Example",
      country: "France",
      city: "Paris",
      url: "https://example.com/jobs/abc",
    },
    ...changes,
  });
}

test("event IDs are stable across republishing", () => {
  const first = event();
  expect(event().event_id).toBe(first.event_id);
  expect(event("ABC", { observed_at: new Date("2026-01-01T00:00:00Z") }).event_id).toBe(first.event_id);
  expect(event("other").event_id).not.toBe(first.event_id);
  expect(event("ABC", { type: "closed" }).event_id).not.toBe(first.event_id);
  expect(event("ABC", { source: "workday" }).event_id).not.toBe(first.event_id);
});

test("update event IDs follow offer content", () => {
  const update = event("ABC", { type: "updated" });
  expect(event("ABC", { type: "updated" }).event_id).toBe(update.event_id);
  const changed = { ...toPayload(update).offer, title: "Lead" };
  expect(event("ABC", { type: "updated", offer: changed }).event_id).not.toBe(update.event_id);
});

test("only sources with a collector are accepted", () => {
  // @ts-expect-error: "wttj" is not a source.
  expect(() => event("ABC", { source: "wttj" })).toThrow();
});

test("unknown top-level fields are rejected", () => {
  const { text } = SAMPLES[0] as { text: string };
  expect(() => parseOfferEvent(JSON.stringify({ ...JSON.parse(text), extra: 1 }))).toThrow();
});

test("a source identity with surrounding whitespace is rejected", () => {
  expect(() => event(" ABC")).toThrow(/whitespace/);
});

test("naive timestamps are rejected", () => {
  const { text } = SAMPLES[0] as { text: string };
  expect(() => parseOfferEvent(JSON.stringify({ ...JSON.parse(text), observed_at: "2026-10-18T22:16:00" }))).toThrow();
});

test("text limits count characters (code points)", () => {
  expect(event("ABC", { offer: { ...toPayload(event()).offer, title: "😀".repeat(256) } }).offer.title).toHaveLength(
    512,
  );
  expect(() => event("ABC", { offer: { ...toPayload(event()).offer, title: "😀".repeat(257) } })).toThrow();
});

test("URLs are stored in normal form", () => {
  expect(event("ABC", { offer: { ...toPayload(event()).offer, url: "https://Example.com" } }).offer.url).toBe(
    "https://example.com/",
  );
});

function withLocations(locations: { country: string; city: string }[]) {
  return event("ABC", { offer: { ...toPayload(event()).offer, locations } }).offer;
}

function withPlace(place: { country?: string; city?: string }) {
  return event("ABC", { offer: { ...toPayload(event()).offer, ...place } }).offer;
}

test.each([
  ["FR", "FR"],
  [" fr ", "FR"],
  // Business France names, which messages sent before ISO codes still carry.
  ["CANADA", "CA"],
  ["ETATS-UNIS", "US"],
  ["TCHEQUIE / REPUBLIQUE TCHEQUE", "CZ"],
  ["États-Unis", "US"],
  ["ISRAEL", "IL"],
  // A code that Business France still uses after ISO withdrew it.
  ["AN", "AN"],
  // A code that ISO leaves to users, and Business France and Workday use for Kosovo.
  ["XK", "XK"],
  ["N/A", ""],
  ["", ""],
  ["Atlantis", ""],
  // Two letters that no country has.
  ["XX", ""],
  ["zz", ""],
])("country %j is stored as %j", (country, code) => {
  expect(withPlace({ country }).locations[0].country).toBe(code);
});

test.each([
  ["Vélizy-Villacoublay", "Vélizy-Villacoublay"],
  ["  Saint   Julian ", "Saint Julian"],
  ["NYC", "NYC"],
  ["N/A", ""],
])("city %j is stored as %j", (city, cleaned) => {
  expect(withPlace({ city }).locations[0].city).toBe(cleaned);
});

test("country names are in French", () => {
  expect(countryName("ES")).toBe("Espagne");
  expect(countryName("US")).toBe("États-Unis");
  expect(countryName("")).toBe("");
  // ICU names the withdrawn code after Curaçao, one of its five islands.
  expect(countryName("AN")).toBe("Antilles néerlandaises");
});

test.each(["XX", "N/A"])("an unknown code %j has no country name", (code) => {
  expect(countryName(code)).toBe("");
});

test("truncation counts characters like the limits", () => {
  expect(truncate("abcdef", 4)).toBe("abcd");
  expect(truncate("abc", 4)).toBe("abc");
  expect(truncate("ab😀cd", 3)).toBe("ab😀");
});

test("an offer without locations has its primary location", () => {
  expect(event().offer.locations).toEqual([{ country: "FR", city: "Paris" }]);
});

test("each location is stored with an ISO country", () => {
  const offer = withLocations([
    { country: "France", city: "Paris" },
    { country: "ESPAGNE", city: " Madrid " },
  ]);
  expect(offer.locations).toEqual([
    { country: "FR", city: "Paris" },
    { country: "ES", city: "Madrid" },
  ]);
});

test("the first location must be the primary one", () => {
  expect(() => withLocations([{ country: "ES", city: "Madrid" }])).toThrow(/primary/);
});

test("only extra locations change the content hash", () => {
  // Offers with one location keep the hash they had before locations existed.
  const single = event().offer;
  expect(contentHash(withLocations([{ country: "FR", city: "Paris" }]))).toBe(contentHash(single));
  expect(contentHash(withLocations([...single.locations, { country: "ES", city: "Madrid" }]))).not.toBe(
    contentHash(single),
  );
});

test("several locations survive serialization", () => {
  const original = event("ABC", {
    offer: {
      ...toPayload(event()).offer,
      locations: [
        { country: "FR", city: "Paris" },
        { country: "ES", city: "Madrid" },
      ],
    },
  });
  expect(toPayload(event()).offer.locations).toBeUndefined();
  expect(toPayload(original).offer.locations).toEqual(original.offer.locations);
  expect(parseOfferEvent(serializeOfferEvent(original)).offer.locations).toEqual(original.offer.locations);
});

test("serialization round-trips", () => {
  const original = event();
  expect(parseOfferEvent(serializeOfferEvent(original))).toEqual(original);
});

test.each([
  ["SAINT-DENIS", "Saint-Denis"],
  ["L'AQUILA", "L'Aquila"],
  ["ÉVRY-COURCOURONNES", "Évry-Courcouronnes"],
  ["NEW YORK (NY)", "New York (Ny)"],
  ["FRANKFURT (MAIN)", "Frankfurt (Main)"],
  ["FRANCFORT/MAIN", "Francfort/Main"],
  ["WASHINGTON D.C.", "Washington D.C."],
])("titleCase(%j) is %j", (value, expected) => {
  expect(titleCase(value)).toBe(expected);
});

test("the stores' country check is the SQL in their migrations", () => {
  // The migrations froze this text; drizzle-kit adds a migration when the schema's text differs.
  const known = `'${JSON.stringify(["", ...COUNTRY_CODES])}'::jsonb`;
  const places = `jsonb_path_query_array("offers"."payload", '$.offer.locations[*].country')`;
  expect(payloadCountriesCheck({ table: "offers", column: "payload" })).toBe(
    `(jsonb_build_array("offers"."payload"->'offer'->'country') || ${places}) <@ ${known}` +
      ` AND jsonb_array_length(${places}) = ` +
      `jsonb_array_length(COALESCE("offers"."payload"->'offer'->'locations', '[]'::jsonb))`,
  );
});

test.each([
  ["Offers", "payload"],
  ["offers", ""],
  ["offers", 'payload"; DROP TABLE offers; --'],
])("the stores' country check refuses the identifiers %j and %j", (table, column) => {
  expect(() => payloadCountriesCheck({ table, column })).toThrow(/identifier/);
});
