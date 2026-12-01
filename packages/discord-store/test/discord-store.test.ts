import type { Pool } from "@bovie/postgres-common";
import { claim, finish, retryLater } from "@bovie/postgres-common/queue";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { accept, DELIVERIES } from "../src/index.ts";
import { upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

async function count(pool: Pool, table: string): Promise<number> {
  const [row] = await pool`SELECT COUNT(*)::int AS n FROM ${pool(table)}`;
  return row?.n as number;
}

function secondsFromNow(seconds: number): Date {
  return new Date(Date.now() + seconds * 1000);
}

describeWithPostgres("discord store", () => {
  test("duplicate ingestion creates one pending delivery", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    expect(await accept(pool, discovered)).toBe(true);
    expect(await accept(pool, discovered)).toBe(false);
    expect(await count(pool, "inbox")).toBe(1);
    expect(await count(pool, DELIVERIES)).toBe(1);
  });

  test("a reused event ID for another offer is rejected", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(pool, discovered);
    await expect(accept(pool, { ...discovered, source_offer_id: "other" })).rejects.toThrow(/different offer/);
  });

  test("a republished event is accepted once", async () => {
    const { pool } = await createDatabase(upgrade);
    expect(await accept(pool, sampleEvent())).toBe(true);
    expect(await accept(pool, sampleEvent("ABC", { observed_at: secondsFromNow(7200) }))).toBe(false);
    expect(await count(pool, "inbox")).toBe(1);
    expect(await count(pool, DELIVERIES)).toBe(1);
  });

  test("only discoveries create deliveries", async () => {
    const { pool } = await createDatabase(upgrade);
    expect(await accept(pool, sampleEvent("ABC", { type: "updated" }))).toBe(false);
    expect(await accept(pool, sampleEvent("ABC", { type: "closed" }))).toBe(false);
    expect(await count(pool, "inbox")).toBe(2);
    expect(await count(pool, DELIVERIES)).toBe(0);
  });

  test("a failed delivery insert rolls back the inbox", async () => {
    const { pool } = await createDatabase(upgrade);
    // A trigger fails the delivery insert, after the inbox insert in the same transaction.
    await pool.unsafe(`
      CREATE FUNCTION fail_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected failure before delivery insert'; END $$;
      CREATE TRIGGER fail_delivery BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION fail_delivery();
    `);
    await expect(accept(pool, sampleEvent())).rejects.toThrow("injected failure");
    expect(await count(pool, DELIVERIES)).toBe(0);
    expect(await count(pool, "inbox")).toBe(0);
  });

  test("lease expiry and stale completion", async () => {
    const { pool } = await createDatabase(upgrade);
    await accept(pool, sampleEvent());
    const now = secondsFromNow(1);
    const first = await claim(pool, DELIVERIES, { now, leaseSeconds: 10 });
    expect(first).not.toBeNull();
    expect(await claim(pool, DELIVERIES, { now })).toBeNull();
    const later = new Date(now.getTime() + 11_000);
    const second = await claim(pool, DELIVERIES, { now: later });
    expect(second).not.toBeNull();
    expect(first?.token).not.toBe(second?.token);
    expect(await finish(pool, DELIVERIES, first!, { now: later })).toBe(false);
    expect(await finish(pool, DELIVERIES, second!, { now: later })).toBe(true);
    expect(await claim(pool, DELIVERIES, { now: later })).toBeNull();
  });

  test("a failed delivery remains pending", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(pool, discovered);
    const now = secondsFromNow(1);
    const first = await claim(pool, DELIVERIES, { now });
    expect(first?.payload).toMatchObject({ event_id: discovered.event_id });
    expect(await retryLater(pool, DELIVERIES, first!, { now })).toBe(true);
    expect(await claim(pool, DELIVERIES, { now })).toBeNull();
    const retry = new Date(now.getTime() + 61_000);
    const second = await claim(pool, DELIVERIES, { now: retry });
    expect(second?.attempts).toBe(2);
    expect(await finish(pool, DELIVERIES, second!, { now: retry })).toBe(true);
  });

  test("claims use the database clock by default", async () => {
    const { pool } = await createDatabase(upgrade);
    await accept(pool, sampleEvent());
    const work = await claim(pool, DELIVERIES);
    expect(work).not.toBeNull();
    expect(await finish(pool, DELIVERIES, work!)).toBe(true);
  });
});
