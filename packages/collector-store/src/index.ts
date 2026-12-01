/**
 * Each source owns a separate copy of this schema and its own credentials.
 *
 * Collectors publish an event and wait for the broker acknowledgment before recording the
 * offer here. A crash in between republishes the same event ID on the next run, and consumers
 * drop the duplicate.
 *
 * A scraper usually breaks silently: the source returns an empty result instead of an error.
 * Each checkpoint records when its scan last returned results, and `requireRecentResults`
 * fails the run once that is older than MAX_SILENCE_MS.
 */

import { contentHash, type OfferEvent, toPayload } from "@bovie/offer-events";
import type { Pool } from "@bovie/postgres-common";

// Collectors run every 2 hours, so this is 6 runs in a row without results.
export const MAX_SILENCE_MS = 12 * 60 * 60 * 1000;

/** The source returned no results for too long; its API may have changed. */
export class SourceSilent extends Error {
  override name = "SourceSilent";
}

/** Whether this collector already published the offer. Identities are case-sensitive. */
export async function seen(pool: Pool, sourceOfferId: string): Promise<boolean> {
  const rows = await pool`SELECT 1 FROM offers WHERE source_offer_id = ${sourceOfferId}`;
  return rows.length > 0;
}

/**
 * Record published offers, refresh `last_seen_at` for the page's offers, and checkpoint, in
 * one transaction. Call only after the broker acknowledged every event in `published`.
 */
export async function recordPage(
  pool: Pool,
  published: Iterable<OfferEvent>,
  observed: Iterable<string>,
  scan: string,
  offset: number,
): Promise<void> {
  const now = new Date();
  await pool.begin(async (sql) => {
    for (const event of published) {
      // A concurrent run may have recorded the same offer first; keep its row.
      await sql`
        INSERT INTO offers (source_offer_id, observed_at, event_id, payload, content_hash, last_seen_at)
        VALUES (${event.source_offer_id}, ${event.observed_at}, ${event.event_id}, ${sql.json(toPayload(event))},
                ${contentHash(event.offer)}, ${now})
        ON CONFLICT DO NOTHING`;
    }
    const identities = [...observed];
    if (identities.length > 0) {
      await sql`UPDATE offers SET last_seen_at = ${now} WHERE source_offer_id IN ${sql(identities)}`;
    }
    // An empty page keeps the last time the scan returned results.
    await sql`
      INSERT INTO checkpoints (scan, "offset", results_seen_at)
      VALUES (${scan}, ${offset}, ${identities.length > 0 ? now : null})
      ON CONFLICT (scan) DO UPDATE SET
        "offset" = excluded."offset",
        results_seen_at = COALESCE(excluded.results_seen_at, checkpoints.results_seen_at)`;
  });
}

/**
 * Throw SourceSilent unless the scan returned results within MAX_SILENCE_MS.
 * Call at the end of each run, after the last `recordPage`.
 */
export async function requireRecentResults(pool: Pool, scan: string): Promise<void> {
  const [row] = await pool`SELECT results_seen_at FROM checkpoints WHERE scan = ${scan}`;
  const seenAt = (row?.results_seen_at as Date | null | undefined) ?? null;
  if (seenAt === null) {
    throw new SourceSilent("The source has not returned any results yet");
  }
  if (Date.now() - seenAt.getTime() > MAX_SILENCE_MS) {
    throw new SourceSilent(`The source has returned no results since ${seenAt.toISOString()}`);
  }
}
