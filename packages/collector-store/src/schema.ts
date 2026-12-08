/**
 * The collector schema. Each collector owns a separate database with these tables.
 *
 * Change a table here, then run `pnpm --filter @bovie/collector-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import { COUNTRY_CODES, type OfferPayload } from "@bovie/offer-events";
import { sql } from "drizzle-orm";
import {
  bigint,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/** The countries that an offer may carry, as an SQL JSON array: "" (unknown) and COUNTRY_CODES. */
const knownCountries = sql.raw(`'${JSON.stringify(["", ...COUNTRY_CODES])}'::jsonb`);

/**
 * Published offers. `last_seen_at` is the last time a search listed the offer. Each country
 * of the payload, the primary one and one in each place of `locations`, must be in
 * COUNTRY_CODES, or "".
 */
export const offers = pgTable(
  "offers",
  {
    sourceOfferId: varchar("source_offer_id", { length: 255 }).primaryKey(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    eventId: uuid("event_id").notNull().unique(),
    payload: jsonb("payload").$type<OfferPayload>().notNull(),
    contentHash: char("content_hash", { length: 64 }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "offers_country_iso",
      sql`(jsonb_build_array(${table.payload}->'offer'->'country') || jsonb_path_query_array(${table.payload}, '$.offer.locations[*].country')) <@ ${knownCountries} AND jsonb_array_length(jsonb_path_query_array(${table.payload}, '$.offer.locations[*].country')) = jsonb_array_length(COALESCE(${table.payload}->'offer'->'locations', '[]'::jsonb))`,
    ),
  ],
);

/** One row per scan: the last time it returned results. */
export const checkpoints = pgTable("checkpoints", {
  scan: varchar("scan", { length: 64 }).primaryKey(),
  /**
   * Unused: no code reads or writes it. It stays, nullable, because the previous release still
   * writes it when it runs against this schema, during a deploy or after a rollback.
   * Issue #96 drops it once no rollback to that release is planned.
   */
  offset: integer("offset"),
  resultsSeenAt: timestamp("results_seen_at", { withTimezone: true }),
});

/** Every HTTP response the collector received, kept for debugging; see raw-responses.ts. */
export const rawResponses = pgTable(
  "raw_responses",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    runId: uuid("run_id").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    method: varchar("method", { length: 16 }).notNull(),
    url: text("url").notNull(),
    requestBody: text("request_body"),
    status: smallint("status").notNull(),
    body: text("body"),
  },
  (table) => [index("raw_responses_fetched_at").on(table.fetchedAt)],
);
