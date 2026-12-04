/** Collection against a migrated collector database. */

import { checkpoints, offers } from "@bovie/collector-store";
import { upgrade } from "@bovie/collector-store/migrations";
import { describeWithPostgres, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { CollectionFailed, collect } from "../src/workday.ts";
import { API, board, fakeFetch, noWait, pages, posting, run, type SentRequest } from "./fixtures.ts";

const createDatabase = testDatabases();

describeWithPostgres("collection with the collector database", () => {
  test("pagination records offers and skips known ones", async () => {
    const { db } = await createDatabase(upgrade);
    const requests: SentRequest[] = [];
    const serve = pages([
      Array.from({ length: 20 }, (_, i) => posting(`job-${i}`)),
      [posting("job-20"), posting("job-21")],
    ]);
    const handler = (request: SentRequest) => {
      requests.push(request);
      return serve(request);
    };
    const first = await run(db, handler, [board()], { limit: 40 });
    expect(first.map((event) => event.source_offer_id.split("/").at(-1))).toEqual(
      Array.from({ length: 22 }, (_, i) => `job-${i}`),
    );
    expect(requests.filter((r) => r.method === "POST").map((r) => r.body)).toEqual([
      { limit: 20, offset: 0, searchText: "", appliedFacets: {} },
      { limit: 20, offset: 20, searchText: "", appliedFacets: {} },
    ]);
    expect(requests.every((r) => r.url.href.startsWith(`https://example.wd3.myworkdayjobs.com${API}/`))).toBe(true);
    requests.length = 0;
    expect(await run(db, handler, [board()], { limit: 40 })).toEqual([]);
    expect(requests.every((request) => request.method === "POST")).toBe(true);
    expect(await db.$count(offers)).toBe(22);
  });

  test("failed page keeps earlier pages and fails the run", async () => {
    const { db } = await createDatabase(upgrade);
    const serve = pages([Array.from({ length: 20 }, (_, i) => posting(`job-${i}`)), [posting("job-20")]]);
    const handler = (request: SentRequest) =>
      request.method === "POST" && request.body.offset === 20 ? new Response(null, { status: 503 }) : serve(request);
    const published: unknown[] = [];
    await expect(
      collect(db, fakeFetch(handler), async (event) => void published.push(event), [board()], {
        wait: noWait,
        sleep: noWait,
      }),
    ).rejects.toThrow(CollectionFailed);
    expect(published).toHaveLength(20);
    expect(await db.$count(offers)).toBe(20);
    expect((await db.select({ offset: checkpoints.offset }).from(checkpoints))[0]?.offset).toBe(0);
  });

  test("failed detail does not commit the page", async () => {
    const { db } = await createDatabase(upgrade);
    const serve = pages([[posting("first"), posting("second")]]);
    const handler = (request: SentRequest) =>
      request.url.pathname.endsWith("/second") ? new Response(null, { status: 503 }) : serve(request);
    await expect(run(db, handler, [board()])).rejects.toThrow(CollectionFailed);
    expect(await db.$count(offers)).toBe(0);
    expect(await db.$count(checkpoints)).toBe(0);
  });

  test("board without results fails", async () => {
    const { db } = await createDatabase(upgrade);
    await expect(run(db, pages([[]]), [board()])).rejects.toThrow(/example\/Careers/);
  });
});
