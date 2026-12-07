import { toPayload } from "@bovie/offer-events";
import type { DatabaseConfig } from "@bovie/postgres-common";
import { upgradeSchema } from "@bovie/postgres-common/migrate";
import { describeWithPostgres, legacyPayload, migrationsUpTo, sampleEvent, testDatabases } from "@bovie/test-support";
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { inbox, markDelivered, record } from "../src/index.ts";
import { MIGRATIONS_FOLDER, upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

function secondsFromNow(seconds: number): Date {
  return new Date(Date.now() + seconds * 1000);
}

/** An `upgrade` that stops after the migration named `tag`, to test later migrations on old data. */
function upgradeTo(tag: string) {
  const folder = migrationsUpTo(MIGRATIONS_FOLDER, tag);
  return (config: DatabaseConfig) => upgradeSchema(config, folder);
}

describeWithPostgres("discord store", () => {
  test("stored country names become ISO codes", async () => {
    const { db, config } = await createDatabase(upgradeTo("0001_delivered_at"));
    const stored = { CANADA: "CA", "ETATS-UNIS": "US", "N/A": "", FR: "FR" };
    for (const [index, country] of Object.keys(stored).entries()) {
      const payload = legacyPayload(`offer-${index}`, country);
      await db.insert(inbox).values({ eventId: payload.event_id, payload, receivedAt: new Date() });
    }
    await upgrade(config);
    const rows = await db.execute<{ country: string }>(
      sql`SELECT payload->'offer'->>'country' AS country FROM inbox ORDER BY payload->>'source_offer_id'`,
    );
    expect(rows.map((row) => row.country)).toEqual(Object.values(stored));
  });

  test("the database refuses a country that is not an ISO code", async () => {
    const { db } = await createDatabase(upgrade);
    const payload = legacyPayload("ABC", "CANADA");
    await expect(
      db.insert(inbox).values({ eventId: payload.event_id, payload, receivedAt: new Date() }),
    ).rejects.toHaveProperty("cause.code", "23514");
  });

  test("a discovery stays due until it is delivered", async () => {
    // A crash between the post and markDelivered redelivers the message; it must still be due.
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    expect(await record(db, discovered)).toBe(true);
    expect(await record(db, discovered)).toBe(true);
    await markDelivered(db, discovered.event_id);
    expect(await record(db, discovered)).toBe(false);
  });

  test("a republished event is delivered once", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    expect(await record(db, discovered)).toBe(true);
    await markDelivered(db, discovered.event_id);
    expect(await record(db, sampleEvent("ABC", { observed_at: secondsFromNow(7200) }))).toBe(false);
    expect(await db.$count(inbox)).toBe(1);
  });

  test("only discoveries are due", async () => {
    const { db } = await createDatabase(upgrade);
    expect(await record(db, sampleEvent("ABC", { type: "updated" }))).toBe(false);
    expect(await record(db, sampleEvent("ABC", { type: "closed" }))).toBe(false);
    expect(await db.$count(inbox)).toBe(2);
  });

  test("a reused event ID for another offer is rejected", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await record(db, discovered);
    await expect(record(db, { ...discovered, source_offer_id: "other" })).rejects.toThrow(/different offer/);
  });

  test("the upgrade keeps sent messages sent and pending messages due", async () => {
    // Before discord-notifier, discord-sender worked a `deliveries` queue table.
    const { db, config } = await createDatabase(upgradeTo("0000_initial"));
    const sent = sampleEvent("SENT");
    const pending = sampleEvent("PENDING");
    for (const [event, completedAt] of [
      [sent, new Date().toISOString()],
      [pending, null],
    ] as const) {
      const payload = JSON.stringify(toPayload(event));
      await db.execute(
        sql`INSERT INTO inbox (event_id, payload, received_at) VALUES (${event.event_id}, ${payload}::jsonb, now())`,
      );
      await db.execute(sql`
        INSERT INTO deliveries (event_id, payload, attempts, available_at, completed_at)
        VALUES (${event.event_id}, ${payload}::jsonb, 1, now(), ${completedAt}::timestamptz)`);
    }
    await upgrade(config);
    expect(await record(db, sent)).toBe(false);
    expect(await record(db, pending)).toBe(true);
  });
});
