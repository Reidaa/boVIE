/**
 * The Discord schema: the inbox of received events and their delivery state.
 *
 * Change a table here, then run `pnpm --filter @bovie/discord-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import type { OfferPayload } from "@bovie/offer-events";
import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Every event discord-notifier received, once. `deliveredAt` is set when Discord saved it.
 * The payload's country must be an ISO 3166-1 alpha-2 code, or "" when unknown.
 */
export const inbox = pgTable(
  "inbox",
  {
    eventId: uuid("event_id").primaryKey(),
    payload: jsonb("payload").$type<OfferPayload>().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [check("inbox_country_iso", sql`${table.payload}->'offer'->>'country' ~ '^([A-Z]{2})?$'`)],
);
