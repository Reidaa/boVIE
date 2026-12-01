/** Collection against a migrated collector database. */

import { upgrade } from "@bovie/collector-store/migrations";
import type { Pool } from "@bovie/postgres-common";
import { describeWithPostgres, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { CollectionFailed, collect } from "../src/workday.ts";
import { API, board, fakeFetch, noWait, pages, posting, run, type SentRequest } from "./fixtures.ts";

const createDatabase = testDatabases();

async function scalar(pool: Pool, sql: string): Promise<unknown> {
  const [row] = await pool.unsafe(sql);
  return row && Object.values(row)[0];
}

describeWithPostgres("collection with the collector database", () => {
  test("pagination records offers and skips known ones", async () => {
    const { pool } = await createDatabase(upgrade);
    const requests: SentRequest[] = [];
    const serve = pages([
      Array.from({ length: 20 }, (_, i) => posting(`job-${i}`)),
      [posting("job-20"), posting("job-21")],
    ]);
    const handler = (request: SentRequest) => {
      requests.push(request);
      return serve(request);
    };
    const first = await run(pool, handler, [board()], { limit: 40 });
    expect(first.map((event) => event.source_offer_id.split("/").at(-1))).toEqual(
      Array.from({ length: 22 }, (_, i) => `job-${i}`),
    );
    expect(requests.filter((r) => r.method === "POST").map((r) => r.body)).toEqual([
      { limit: 20, offset: 0, searchText: "", appliedFacets: {} },
      { limit: 20, offset: 20, searchText: "", appliedFacets: {} },
    ]);
    expect(requests.every((r) => r.url.href.startsWith(`https://example.wd3.myworkdayjobs.com${API}/`))).toBe(true);
    requests.length = 0;
    expect(await run(pool, handler, [board()], { limit: 40 })).toEqual([]);
    expect(requests.every((request) => request.method === "POST")).toBe(true);
    expect(await scalar(pool, "SELECT COUNT(*)::int FROM offers")).toBe(22);
  });

  test("failed page keeps earlier pages and fails the run", async () => {
    const { pool } = await createDatabase(upgrade);
    const serve = pages([Array.from({ length: 20 }, (_, i) => posting(`job-${i}`)), [posting("job-20")]]);
    const handler = (request: SentRequest) =>
      request.method === "POST" && request.body.offset === 20 ? new Response(null, { status: 503 }) : serve(request);
    const published: unknown[] = [];
    await expect(
      collect(pool, fakeFetch(handler), async (event) => void published.push(event), [board()], { wait: noWait }),
    ).rejects.toThrow(CollectionFailed);
    expect(published).toHaveLength(20);
    expect(await scalar(pool, "SELECT COUNT(*)::int FROM offers")).toBe(20);
    expect(await scalar(pool, 'SELECT "offset" FROM checkpoints')).toBe(0);
  });

  test("failed detail does not commit the page", async () => {
    const { pool } = await createDatabase(upgrade);
    const serve = pages([[posting("first"), posting("second")]]);
    const handler = (request: SentRequest) =>
      request.url.pathname.endsWith("/second") ? new Response(null, { status: 503 }) : serve(request);
    await expect(run(pool, handler, [board()])).rejects.toThrow(CollectionFailed);
    expect(await scalar(pool, "SELECT COUNT(*)::int FROM offers")).toBe(0);
    expect(await scalar(pool, "SELECT COUNT(*)::int FROM checkpoints")).toBe(0);
  });

  test("board without results fails", async () => {
    const { pool } = await createDatabase(upgrade);
    await expect(run(pool, pages([[]]), [board()])).rejects.toThrow(/example\/Careers/);
  });
});
