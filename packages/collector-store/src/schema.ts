/**
 * The collector schema. Each collector owns a separate database with these tables.
 *
 * Change a table here, then run `pnpm --filter @bovie/collector-store db:generate` to add a
 * migration to `./drizzle`. Never edit a migration that has run.
 */
import type { OfferPayload } from "@bovie/offer-events";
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

/**
 * Published offers. `last_seen_at` is the last time a search listed the offer. The payload's
 * country must be an ISO 3166-1 alpha-2 code, or "" when unknown.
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
  (table) => [check("offers_country_iso", sql`${table.payload}->'offer'->>'country' ~ '^([A-Z]{2})?$'`)],
);

/** One row per scan: its last offset and the last time it returned results. */
export const checkpoints = pgTable("checkpoints", {
  scan: varchar("scan", { length: 64 }).primaryKey(),
  offset: integer("offset").notNull(),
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
