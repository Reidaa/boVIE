/**
 * The Discord schema: the inbox of received events and the queued messages (`deliveries`).
 *
 * Change a table here, then run `pnpm --filter @bovie/discord-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import type { OfferPayload } from "@bovie/offer-events";
import { queueTable } from "@bovie/postgres-common/queue-table";
import { jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

/** Every event discord-intake received, once. */
export const inbox = pgTable("inbox", {
  eventId: uuid("event_id").primaryKey(),
  payload: jsonb("payload").$type<OfferPayload>().notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
});

/** The queue of pending Discord messages, worked by discord-sender. */
export const deliveries = queueTable("deliveries");
