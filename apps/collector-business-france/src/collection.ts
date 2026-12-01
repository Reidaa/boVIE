/**
 * One collection run: page through a Business France search, publish each new offer as a
 * discovery event, and record each page in the collector store.
 *
 * The CLI calls `collect` with the real API client and publisher. System tests call it with
 * stubbed `search` and `fetchJob` functions.
 */
import { createHash } from "node:crypto";
import { logger } from "@bovie/cli-common";
import { recordPage, requireRecentResults, seen } from "@bovie/collector-store";
import { createOfferEvent, type OfferEvent, truncate } from "@bovie/offer-events";
import type { Pool } from "@bovie/postgres-common";
import { displayFields } from "./display.ts";
import type { Job } from "./job.ts";
import type { SearchParameters } from "./search.ts";

/** The discovery event of a Business France offer. */
export function normalize(job: Job): OfferEvent {
  return createOfferEvent({
    type: "discovered",
    source: "business_france",
    source_offer_id: String(job.id),
    offer: {
      title: truncate(job.missionTitle, 256),
      organization: job.organizationName,
      country: job.countryName,
      city: job.cityName || job.cityAffectation,
      url: `https://mon-vie-via.businessfrance.fr/offres/${job.id}`,
      fields: displayFields(job),
    },
  });
}

/**
 * The checkpoint key of a search: SHA-256 of its API body. `collect` records each page under it,
 * so the same search resumes the same checkpoint.
 */
function scanKey(params: SearchParameters): string {
  return createHash("sha256").update(JSON.stringify(params)).digest("hex");
}

export interface CollectOptions {
  /** The offer IDs of one page of results, e.g. `BusinessFranceApi.searchIds`. */
  search: (params: SearchParameters) => number[] | Promise<number[]>;
  /** The offer, or null when it is gone, e.g. `BusinessFranceApi.getFromId`. */
  fetchJob: (offerId: number) => Job | null | Promise<Job | null>;
  /** Publish one event and wait for the broker acknowledgment, e.g. `Publisher.publish`. */
  publish: (event: OfferEvent) => void | Promise<void>;
  /** Results per search request. */
  pageSize?: number;
}

/**
 * Collect up to `params.limit` search results, then fail with SourceSilent when the search has
 * returned nothing for too long.
 */
export async function collect(
  params: SearchParameters,
  pool: Pool,
  { search, fetchJob, publish, pageSize = 25 }: CollectOptions,
): Promise<void> {
  const scan = scanKey(params);
  let offset = 0;
  // Replaying from zero is intentional: offset-based results can move between runs.
  while (offset < params.limit) {
    const size = Math.min(pageSize, params.limit - offset);
    const ids = await search({ ...params, skip: offset, limit: size });
    const events: OfferEvent[] = [];
    for (const identity of ids) {
      if (await seen(pool, String(identity))) {
        continue;
      }
      const job = await fetchJob(identity);
      if (job === null) {
        continue;
      }
      events.push(normalize(job));
    }
    offset += ids.length;
    // Publish before recording: an unrecorded offer is published again next run.
    for (const event of events) {
      await publish(event);
    }
    await recordPage(pool, events, ids.map(String), scan, offset);
    for (const event of events) {
      logger.info("New offer: %s in %s at %s", event.offer.title, event.offer.country, event.offer.organization);
    }
    if (ids.length < size) {
      break;
    }
  }
  await requireRecentResults(pool, scan);
}
