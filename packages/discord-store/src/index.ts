/**
 * Discord database: the inbox of received events and the queued messages (`deliveries`).
 *
 * discord-intake calls `accept` for each event. discord-sender works through `deliveries`
 * with the queue functions of `@bovie/postgres-common/queue`.
 */

import { type OfferEvent, type OfferPayload, toPayload } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { eq } from "drizzle-orm";
import { deliveries, inbox } from "./schema.ts";

export { deliveries, inbox } from "./schema.ts";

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
export async function accept(db: Database, event: OfferEvent): Promise<boolean> {
  const payload = toPayload(event);
  return db.transaction(async (tx) => {
    await tx
      .insert(inbox)
      .values({ eventId: event.event_id, payload, receivedAt: new Date() })
      .onConflictDoNothing({ target: inbox.eventId });
    const [saved] = await tx.select({ payload: inbox.payload }).from(inbox).where(eq(inbox.eventId, event.event_id));
    if (saved === undefined || identity(saved.payload) !== identity(event)) {
      throw new Error("Event ID already belongs to a different offer");
    }
    if (event.type !== "discovered") {
      return false;
    }
    if ((await tx.$count(deliveries, eq(deliveries.eventId, event.event_id))) > 0) {
      return false;
    }
    await tx.insert(deliveries).values({ eventId: event.event_id, payload, attempts: 0, availableAt: new Date() });
    return true;
  });
}
