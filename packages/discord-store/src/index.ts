/**
 * Discord database: the inbox of received events and their delivery state.
 *
 * discord-notifier calls `record` for each stream message. When it returns true, the notifier
 * posts the offer to Discord, then calls `markDelivered`, then acknowledges the message.
 */

import { type OfferEvent, type OfferPayload, toPayload } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { eq } from "drizzle-orm";
import { inbox } from "./schema.ts";

export { inbox } from "./schema.ts";

function identity(payload: Pick<OfferPayload, "source" | "source_offer_id" | "type">): string {
  return JSON.stringify([payload.source, payload.source_offer_id, payload.type]);
}

/**
 * Store the event once. Returns whether a Discord message is due: the event is a discovery
 * that Discord has not saved yet.
 *
 * A republished event keeps its ID but can carry a later observed_at, so duplicates are
 * matched on the offer identity, not on the whole payload.
 */
export async function record(db: Database, event: OfferEvent): Promise<boolean> {
  const payload = toPayload(event);
  await db
    .insert(inbox)
    .values({ eventId: event.event_id, payload, receivedAt: new Date() })
    .onConflictDoNothing({ target: inbox.eventId });
  const [saved] = await db
    .select({ payload: inbox.payload, deliveredAt: inbox.deliveredAt })
    .from(inbox)
    .where(eq(inbox.eventId, event.event_id));
  if (saved === undefined || identity(saved.payload) !== identity(event)) {
    throw new Error("Event ID already belongs to a different offer");
  }
  return event.type === "discovered" && saved.deliveredAt === null;
}

/** Record that Discord saved the message of event `eventId`. */
export async function markDelivered(db: Database, eventId: string): Promise<void> {
  await db.update(inbox).set({ deliveredAt: new Date() }).where(eq(inbox.eventId, eventId));
}
