/**
 * Discord database: the inbox of received events and the queued messages (`deliveries`).
 *
 * discord-intake calls `accept` for each event. discord-sender works through `DELIVERIES`
 * with the queue functions of `@bovie/postgres-common/queue`.
 */

import { type OfferEvent, type OfferPayload, toPayload } from "@bovie/offer-events";
import type { Pool } from "@bovie/postgres-common";

/** The queue table of pending Discord messages. */
export const DELIVERIES = "deliveries";

function identity(payload: Pick<OfferPayload, "source" | "source_offer_id" | "type">): string {
  return JSON.stringify([payload.source, payload.source_offer_id, payload.type]);
}

/**
 * Store the event once and queue a Discord delivery for new discoveries. Returns whether it
 * queued a delivery.
 *
 * A republished event keeps its ID but can carry a later observed_at, so duplicates are
 * matched on the offer identity, not on the whole payload.
 */
export async function accept(pool: Pool, event: OfferEvent): Promise<boolean> {
  const payload = toPayload(event);
  return pool.begin(async (sql) => {
    await sql`
      INSERT INTO inbox (event_id, payload, received_at) VALUES (${event.event_id}, ${sql.json(payload)}, ${new Date()})
      ON CONFLICT (event_id) DO NOTHING`;
    const [saved] = await sql`SELECT payload FROM inbox WHERE event_id = ${event.event_id}`;
    const stored = saved?.payload as OfferPayload | undefined;
    if (stored === undefined || identity(stored) !== identity(event)) {
      throw new Error("Event ID already belongs to a different offer");
    }
    if (event.type !== "discovered") {
      return false;
    }
    const [existing] = await sql`SELECT 1 FROM deliveries WHERE event_id = ${event.event_id}`;
    if (existing !== undefined) {
      return false;
    }
    await sql`
      INSERT INTO deliveries (event_id, payload, attempts, available_at)
      VALUES (${event.event_id}, ${sql.json(payload)}, 0, ${new Date()})`;
    return true;
  }) as Promise<boolean>;
}
