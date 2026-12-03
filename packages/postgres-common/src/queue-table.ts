/**
 * The table shape that `./queue.ts` works on. A store declares its queue in its `schema.ts`
 * with `queueTable(name)`, so drizzle-kit generates the table. This file imports only Drizzle,
 * because drizzle-kit loads it when it reads the schema.
 */
import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

/** A queue table: one row per event, claimed with a lease until it is completed. */
export function queueTable(name: string) {
  return pgTable(
    name,
    {
      eventId: uuid("event_id").primaryKey(),
      payload: jsonb("payload").notNull(),
      attempts: integer("attempts").notNull(),
      availableAt: timestamp("available_at", { withTimezone: true }).notNull(),
      claimToken: uuid("claim_token"),
      leaseUntil: timestamp("lease_until", { withTimezone: true }),
      completedAt: timestamp("completed_at", { withTimezone: true }),
    },
    (table) => [index(`${name}_available_at`).on(table.availableAt).where(sql`${table.completedAt} IS NULL`)],
  );
}

export type QueueTable = ReturnType<typeof queueTable>;
