/**
 * Each source owns a separate copy of this schema and its own credentials.
 *
 * A collector hands each page of results to `publishPage`. It publishes the page's new offers
 * and waits for every broker acknowledgment before it records them here. A crash in between
 * republishes the same event IDs on the next run, and consumers drop the duplicates.
 *
 * A scraper usually breaks silently: the source returns an empty result instead of an error.
 * Each checkpoint records when its scan last returned results, and `requireRecentResults`
 * fails the run once that is older than MAX_SILENCE_MS.
 */

import { contentHash, type OfferEvent, toPayload } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { eq, inArray, sql } from "drizzle-orm";
import { checkpoints, offers } from "./schema.ts";

// Collectors run every 2 hours, so this is 6 runs in a row without results.
export const MAX_SILENCE_MS = 12 * 60 * 60 * 1000;

/** The source returned no results for too long; its API may have changed. */
export class SourceSilent extends Error {
  override name = "SourceSilent";
}

/** Whether this collector already published the offer. Identities are case-sensitive. */
export async function seen(db: Database, sourceOfferId: string): Promise<boolean> {
  return (await db.$count(offers, eq(offers.sourceOfferId, sourceOfferId))) > 0;
}

/** Publish one event and resolve once the broker acknowledged it, e.g. `Publisher.publish`. */
export type Publish = (event: OfferEvent) => void | Promise<void>;

/** One page of a scan's results. */
export interface Page {
  /** The page's offers that this collector has not published yet. */
  events: readonly OfferEvent[];
  /** The source identities of every offer the page listed. */
  observed: Iterable<string>;
  scan: string;
  offset: number;
}

/**
 * Publish the page's new offers, then, in one transaction, record them, refresh `last_seen_at`
 * for the page's offers, and checkpoint the scan. A failed publish leaves the page unrecorded.
 */
export async function publishPage(
  db: Database,
  publish: Publish,
  { events, observed, scan, offset }: Page,
): Promise<void> {
  for (const event of events) {
    await publish(event);
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    const rows = events.map((event) => ({
      sourceOfferId: event.source_offer_id,
      observedAt: event.observed_at,
      eventId: event.event_id,
      payload: toPayload(event),
      contentHash: contentHash(event.offer),
      lastSeenAt: now,
    }));
    if (rows.length > 0) {
      // A concurrent run may have recorded the same offer first; keep its row.
      await tx.insert(offers).values(rows).onConflictDoNothing();
    }
    const identities = [...observed];
    if (identities.length > 0) {
      await tx.update(offers).set({ lastSeenAt: now }).where(inArray(offers.sourceOfferId, identities));
    }
    // An empty page keeps the last time the scan returned results.
    await tx
      .insert(checkpoints)
      .values({ scan, offset, resultsSeenAt: identities.length > 0 ? now : null })
      .onConflictDoUpdate({
        target: checkpoints.scan,
        set: {
          offset: sql`excluded."offset"`,
          resultsSeenAt: sql`COALESCE(excluded.results_seen_at, ${checkpoints.resultsSeenAt})`,
        },
      });
  });
}

/**
 * Throw SourceSilent unless the scan returned results within MAX_SILENCE_MS.
 * Call at the end of each run, after the last `publishPage`.
 */
export async function requireRecentResults(db: Database, scan: string): Promise<void> {
  const [row] = await db
    .select({ resultsSeenAt: checkpoints.resultsSeenAt })
    .from(checkpoints)
    .where(eq(checkpoints.scan, scan));
  const seenAt = row?.resultsSeenAt ?? null;
  if (seenAt === null) {
    throw new SourceSilent("The source has not returned any results yet");
  }
  if (Date.now() - seenAt.getTime() > MAX_SILENCE_MS) {
    throw new SourceSilent(`The source has returned no results since ${seenAt.toISOString()}`);
  }
}

export { RAW_RESPONSE_RETENTION_MS, startRecording } from "./raw-responses.ts";
export { checkpoints, offers, rawResponses } from "./schema.ts";
