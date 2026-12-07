/**
 * The Discord schema: the inbox of received events and their delivery state.
 *
 * Change a table here, then run `pnpm --filter @bovie/discord-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import { COUNTRY_CODES, type OfferPayload } from "@bovie/offer-events";
import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

/** The countries that an offer may carry, as an SQL JSON array: "" (unknown) and COUNTRY_CODES. */
const knownCountries = sql.raw(`'${JSON.stringify(["", ...COUNTRY_CODES])}'::jsonb`);

/**
 * Every event discord-notifier received, once. `deliveredAt` is set when Discord saved it.
 * Each country of the payload, the primary one and one in each place of `locations`, must be
 * in COUNTRY_CODES, or "".
 */
export const inbox = pgTable(
  "inbox",
  {
    eventId: uuid("event_id").primaryKey(),
    payload: jsonb("payload").$type<OfferPayload>().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "inbox_country_iso",
      sql`(jsonb_build_array(${table.payload}->'offer'->'country') || jsonb_path_query_array(${table.payload}, '$.offer.locations[*].country')) <@ ${knownCountries} AND jsonb_array_length(jsonb_path_query_array(${table.payload}, '$.offer.locations[*].country')) = jsonb_array_length(COALESCE(${table.payload}->'offer'->'locations', '[]'::jsonb))`,
    ),
  ],
);
