import { MAX_SILENCE_MS, SourceSilent } from "@bovie/collector-store";
import { upgrade } from "@bovie/collector-store/migrations";
import type { Pool } from "@bovie/postgres-common";
import type { OfferEvent } from "@bovie/offer-events";
import { describeWithPostgres, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { collect, normalize } from "../src/collection.ts";
import type { Job } from "../src/job.ts";
import { searchParameters } from "../src/search.ts";

function job(identity: number): Job {
  return {
    id: identity,
    missionTitle: "Engineer",
    organizationName: "Example",
    countryName: "Canada",
    cityName: "Montreal",
    cityAffectation: "Montreal",
    missionStartDate: "2026-06-01",
    missionEndDate: "2027-06-01",
    creationDate: "2026-05-01",
    missionDuration: 12,
    activitySectorN1: "Tech",
    indemnite: 2500,
    contactEmail: "jobs@example.com",
    contactName: "Example",
    specializations: [],
    contactURL: null,
  };
}

async function count(pool: Pool, table: string): Promise<number> {
  const [row] = await pool`SELECT COUNT(*)::int AS n FROM ${pool(table)}`;
  return row?.n as number;
}

const createDatabase = testDatabases();

describeWithPostgres("collection", () => {
  test("an interrupted collection replays without skipping", async () => {
    const { pool } = await createDatabase(upgrade);
    const search = (params: { skip: number }) => ({ 0: [1, 2], 2: [3] })[params.skip as 0 | 2];
    const published: OfferEvent[] = [];
    const publish = (event: OfferEvent) => {
      published.push(event);
    };
    const interrupted = (identity: number) => {
      if (identity === 3) {
        throw new Error("upstream failure");
      }
      return job(identity);
    };
    const params = searchParameters({ limit: 3 });
    await expect(collect(params, pool, { search, fetchJob: interrupted, publish, pageSize: 2 })).rejects.toThrow(
      "upstream failure",
    );
    expect(published.map((event) => event.source_offer_id)).toEqual(["1", "2"]);
    await collect(params, pool, { search, fetchJob: job, publish, pageSize: 2 });
    await collect(params, pool, { search, fetchJob: job, publish, pageSize: 2 });
    expect(published.map((event) => event.source_offer_id)).toEqual(["1", "2", "3"]);
    expect(await count(pool, "offers")).toBe(3);
  });

  test("a failed publish leaves the page unrecorded", async () => {
    const { pool } = await createDatabase(upgrade);
    const search = () => [1, 2];
    const published: OfferEvent[] = [];
    const loseSecondAck = (event: OfferEvent) => {
      published.push(event);
      if (published.length === 2) {
        throw new Error("Lost publish acknowledgment");
      }
    };
    const params = searchParameters({ limit: 2 });
    await expect(collect(params, pool, { search, fetchJob: job, publish: loseSecondAck })).rejects.toThrow(
      "Lost publish acknowledgment",
    );
    expect(await count(pool, "offers")).toBe(0);
    expect(await count(pool, "checkpoints")).toBe(0);
    await collect(params, pool, { search, fetchJob: job, publish: (event) => void published.push(event) });
    // The retry republishes both offers under the same event IDs.
    expect(published.slice(2).map((event) => event.event_id)).toEqual(
      published.slice(0, 2).map((event) => event.event_id),
    );
    expect(await count(pool, "offers")).toBe(2);
  });

  test("an offer removed before its details are read is skipped", async () => {
    const { pool } = await createDatabase(upgrade);
    const published: OfferEvent[] = [];
    await collect(searchParameters({ limit: 2 }), pool, {
      search: () => [1, 2],
      fetchJob: (identity) => (identity === 1 ? null : job(identity)),
      publish: (event) => void published.push(event),
    });
    expect(published.map((event) => event.source_offer_id)).toEqual(["2"]);
  });

  test("a source without results for too long fails the run", async () => {
    const { pool } = await createDatabase(upgrade);
    const results = [1];
    const options = { search: () => [...results], fetchJob: job, publish: () => {} };
    const params = searchParameters({ limit: 1 });
    await collect(params, pool, options);
    results.length = 0;
    // A short gap is normal; the run succeeds.
    await collect(params, pool, options);
    await pool`UPDATE checkpoints SET results_seen_at = ${new Date(Date.now() - MAX_SILENCE_MS - 60_000)}`;
    await expect(collect(params, pool, options)).rejects.toThrow(SourceSilent);
  });

  test("a first run without results fails", async () => {
    const { pool } = await createDatabase(upgrade);
    await expect(
      collect(searchParameters({ limit: 1 }), pool, { search: () => [], fetchJob: job, publish: () => {} }),
    ).rejects.toThrow(SourceSilent);
  });
});

test("business france preserves display fields", () => {
  const event = normalize(job(1));
  expect(event.source_offer_id).toBe("1");
  expect(event.offer.country).toBe("Canada");
  expect(event.offer.fields).toHaveLength(14);
});

test("business france long display values are truncated", () => {
  // One oversized value must not reject the whole offer, or its page.
  const event = normalize({ ...job(1), contactEmail: "x".repeat(2000) });
  expect(Math.max(...event.offer.fields.map((field) => field.value.length))).toBe(1024);
});
