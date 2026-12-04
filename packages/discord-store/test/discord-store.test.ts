import { claim, finish, retryLater } from "@bovie/postgres-common/queue";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { accept, deliveries, inbox } from "../src/index.ts";
import { upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

function secondsFromNow(seconds: number): Date {
  return new Date(Date.now() + seconds * 1000);
}

describeWithPostgres("discord store", () => {
  test("duplicate ingestion creates one pending delivery", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    expect(await accept(db, discovered)).toBe(true);
    expect(await accept(db, discovered)).toBe(false);
    expect(await db.$count(inbox)).toBe(1);
    expect(await db.$count(deliveries)).toBe(1);
  });

  test("a reused event ID for another offer is rejected", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(db, discovered);
    await expect(accept(db, { ...discovered, source_offer_id: "other" })).rejects.toThrow(/different offer/);
  });

  test("a republished event is accepted once", async () => {
    const { db } = await createDatabase(upgrade);
    expect(await accept(db, sampleEvent())).toBe(true);
    expect(await accept(db, sampleEvent("ABC", { observed_at: secondsFromNow(7200) }))).toBe(false);
    expect(await db.$count(inbox)).toBe(1);
    expect(await db.$count(deliveries)).toBe(1);
  });

  test("only discoveries create deliveries", async () => {
    const { db } = await createDatabase(upgrade);
    expect(await accept(db, sampleEvent("ABC", { type: "updated" }))).toBe(false);
    expect(await accept(db, sampleEvent("ABC", { type: "closed" }))).toBe(false);
    expect(await db.$count(inbox)).toBe(2);
    expect(await db.$count(deliveries)).toBe(0);
  });

  test("a failed delivery insert rolls back the inbox", async () => {
    const { db } = await createDatabase(upgrade);
    // A trigger fails the delivery insert, after the inbox insert in the same transaction.
    await db.execute(sql`
      CREATE FUNCTION fail_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected failure before delivery insert'; END $$`);
    await db.execute(
      sql`CREATE TRIGGER fail_delivery BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION fail_delivery()`,
    );
    await expect(accept(db, sampleEvent())).rejects.toHaveProperty(
      "cause.message",
      expect.stringContaining("injected failure"),
    );
    expect(await db.$count(deliveries)).toBe(0);
    expect(await db.$count(inbox)).toBe(0);
  });

  test("lease expiry and stale completion", async () => {
    const { db } = await createDatabase(upgrade);
    await accept(db, sampleEvent());
    const now = secondsFromNow(1);
    const first = await claim(db, deliveries, { now, leaseSeconds: 10 });
    expect(first).not.toBeNull();
    expect(await claim(db, deliveries, { now })).toBeNull();
    const later = new Date(now.getTime() + 11_000);
    const second = await claim(db, deliveries, { now: later });
    expect(second).not.toBeNull();
    expect(first?.token).not.toBe(second?.token);
    expect(await finish(db, deliveries, first!, { now: later })).toBe(false);
    expect(await finish(db, deliveries, second!, { now: later })).toBe(true);
    expect(await claim(db, deliveries, { now: later })).toBeNull();
  });

  test("a failed delivery remains pending", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(db, discovered);
    const now = secondsFromNow(1);
    const first = await claim(db, deliveries, { now });
    expect(first?.payload).toMatchObject({ event_id: discovered.event_id });
    expect(await retryLater(db, deliveries, first!, { now })).toBe(true);
    expect(await claim(db, deliveries, { now })).toBeNull();
    const retry = new Date(now.getTime() + 61_000);
    const second = await claim(db, deliveries, { now: retry });
    expect(second?.attempts).toBe(2);
    expect(await finish(db, deliveries, second!, { now: retry })).toBe(true);
  });

  test("claims use the database clock by default", async () => {
    const { db } = await createDatabase(upgrade);
    await accept(db, sampleEvent());
    const work = await claim(db, deliveries);
    expect(work).not.toBeNull();
    expect(await finish(db, deliveries, work!)).toBe(true);
  });
});
