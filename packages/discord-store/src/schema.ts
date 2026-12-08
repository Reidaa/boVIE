/**
 * The Discord schema: the inbox of received events and their delivery state.
 *
 * Change a table here, then run `pnpm --filter @bovie/discord-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import { type OfferPayload, payloadCountriesCheck } from "@bovie/offer-events";
import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

/** The table name, which its country check also qualifies the payload column with. */
const INBOX = "inbox";

/**
 * Every event discord-notifier received, once. `deliveredAt` is set when Discord saved it.
 * Each country of the payload, the primary one and one in each place of `locations`, must be
 * in COUNTRY_CODES, or "".
 */
export const inbox = pgTable(
  INBOX,
  {
    eventId: uuid("event_id").primaryKey(),
    payload: jsonb("payload").$type<OfferPayload>().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [check("inbox_country_iso", sql.raw(payloadCountriesCheck({ table: INBOX, column: table.payload.name })))],
);
