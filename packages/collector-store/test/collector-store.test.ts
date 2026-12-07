import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upgrade as upgradeDiscord } from "@bovie/discord-store/migrations";
import type { OfferEvent } from "@bovie/offer-events";
import { contentHash } from "@bovie/offer-events";
import { type DatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { upgradeSchema } from "@bovie/postgres-common/migrate";
import {
  adminConfig,
  describeWithPostgres,
  dropDatabase,
  legacyPayload,
  migrationsUpTo,
  sampleEvent,
  testDatabases,
  withAdmin,
} from "@bovie/test-support";
import { eq, sql } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { checkpoints, offers, recordPage, requireRecentResults, SourceSilent, seen } from "../src/index.ts";
import { MIGRATIONS_FOLDER, upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

describeWithPostgres("collector store", () => {
  test("stored country names become ISO codes", async () => {
    const { db, config } = await createDatabase((config) =>
      upgradeSchema(config, migrationsUpTo(MIGRATIONS_FOLDER, "0000_initial")),
    );
    const stored = { CANADA: "CA", "ETATS-UNIS": "US", "N/A": "", FR: "FR" };
    for (const [index, country] of Object.keys(stored).entries()) {
      const payload = legacyPayload(`offer-${index}`, country);
      await db.insert(offers).values({
        sourceOfferId: payload.source_offer_id,
        observedAt: new Date(payload.observed_at),
        eventId: payload.event_id,
        payload,
        contentHash: "0".repeat(64),
        lastSeenAt: new Date(),
      });
    }
    await upgrade(config);
    const rows = await db.execute<{ id: string; country: string }>(
      sql`SELECT source_offer_id AS id, payload->'offer'->>'country' AS country FROM offers ORDER BY 1`,
    );
    expect(rows.map((row) => row.country)).toEqual(Object.values(stored));
  });

  test("the database refuses a country that is not an ISO code", async () => {
    const { db } = await createDatabase(upgrade);
    const payload = legacyPayload("ABC", "CANADA");
    const row = {
      sourceOfferId: payload.source_offer_id,
      observedAt: new Date(payload.observed_at),
      eventId: payload.event_id,
      payload,
      contentHash: "0".repeat(64),
      lastSeenAt: new Date(),
    };
    await expect(db.insert(offers).values(row)).rejects.toHaveProperty("cause.code", "23514");
  });

  test("recorded offers keep content hash and sightings", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await recordPage(db, [discovered], [discovered.source_offer_id], "scan", 1);
    await recordPage(db, [discovered, sampleEvent("abc")], ["ABC", "abc"], "scan", 2);
    expect(await seen(db, "ABC")).toBe(true);
    expect(await seen(db, "abc")).toBe(true);
    expect(await db.$count(offers)).toBe(2);
    const [offer] = await db.select().from(offers).where(eq(offers.sourceOfferId, "ABC"));
    expect(offer?.eventId).toBe(discovered.event_id);
    expect(offer?.contentHash).toBe(contentHash(discovered.offer));
    expect(offer?.observedAt).toEqual(discovered.observed_at);
    expect(offer?.payload).toMatchObject({ event_id: discovered.event_id, source_offer_id: "ABC" });
    // Stored as a JSON object, not as a JSON string.
    const [type] = await db.execute(sql`SELECT jsonb_typeof(payload) AS type FROM offers LIMIT 1`);
    expect(type).toEqual({ type: "object" });
    const firstSighting = offer?.lastSeenAt as Date;
    const [checkpoint] = await db.select().from(checkpoints).where(eq(checkpoints.scan, "scan"));
    expect(checkpoint?.offset).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordPage(db, [], ["ABC", "unrecorded"], "scan", 3);
    const [later] = await db
      .select({ lastSeenAt: offers.lastSeenAt })
      .from(offers)
      .where(eq(offers.sourceOfferId, "ABC"));
    expect(later!.lastSeenAt.getTime()).toBeGreaterThan(firstSighting.getTime());
    expect(await seen(db, "unrecorded")).toBe(false);
  });

  test("a failed page rolls back offers and checkpoint", async () => {
    const { db } = await createDatabase(upgrade);
    function* brokenEvents(): Generator<OfferEvent> {
      yield sampleEvent();
      throw new Error("interrupted");
    }
    await expect(recordPage(db, brokenEvents(), [], "scan", 1)).rejects.toThrow("interrupted");
    expect(await db.$count(offers)).toBe(0);
    expect(await db.$count(checkpoints)).toBe(0);
  });

  test("concurrent recording keeps one offer", async () => {
    const { db } = await createDatabase(upgrade);
    await Promise.all(Array.from({ length: 4 }, () => recordPage(db, [sampleEvent()], ["ABC"], "scan", 1)));
    expect(await db.$count(offers)).toBe(1);
  });

  test("a scan without results fails the run", async () => {
    const { db } = await createDatabase(upgrade);
    await expect(requireRecentResults(db, "scan")).rejects.toThrow(SourceSilent);
    await recordPage(db, [], [], "scan", 1);
    await expect(requireRecentResults(db, "scan")).rejects.toThrow("not returned any results yet");
    await recordPage(db, [], ["ABC"], "scan", 2);
    await expect(requireRecentResults(db, "scan")).resolves.toBeUndefined();
    // An empty page keeps the last time the scan returned results.
    await recordPage(db, [], [], "scan", 3);
    await expect(requireRecentResults(db, "scan")).resolves.toBeUndefined();
    await db.update(checkpoints).set({ resultsSeenAt: sql`now() - interval '13 hours'` });
    await expect(requireRecentResults(db, "scan")).rejects.toThrow("no results since");
  });

  test.each([0, 1, 2])("a domain's role cannot connect to other domains (owner %i)", async (owner) => {
    const domains = [
      [await createDatabase(upgrade), "offers"],
      [await createDatabase(upgrade), "offers"],
      [await createDatabase(upgradeDiscord), "inbox"],
    ] as const;
    const [first, ownTable] = domains[owner] as (typeof domains)[number];
    const user = sql.identifier(`bovie_test_${randomUUID().replaceAll("-", "").slice(0, 20)}`);
    const password = randomUUID();
    // Like deploy/postgres-init.sql: only the owner's role may connect to its database.
    await withAdmin(async (db) => {
      await db.execute(sql`CREATE ROLE ${user} LOGIN PASSWORD ${sql.raw(`'${password}'`)}`);
      for (const [database] of domains) {
        await db.execute(sql`REVOKE CONNECT ON DATABASE ${sql.identifier(database.name)} FROM PUBLIC`);
      }
      await db.execute(sql`GRANT CONNECT ON DATABASE ${sql.identifier(first.name)} TO ${user}`);
    });
    await withAdmin((db) => db.execute(sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${user}`), first.name);
    try {
      for (const [index, [database]] of domains.entries()) {
        const restricted = openDatabase({ ...database.config, user: user.value, password }, { max: 1 });
        try {
          if (index === owner) {
            expect(await restricted.execute(sql`SELECT COUNT(*)::int AS n FROM ${sql.identifier(ownTable)}`)).toEqual([
              { n: 0 },
            ]);
          } else {
            await expect(restricted.execute(sql`SELECT 1`)).rejects.toHaveProperty(
              "cause.message",
              expect.stringMatching(/permission denied/),
            );
          }
        } finally {
          await restricted.$client.end();
        }
      }
    } finally {
      await withAdmin((db) => db.execute(sql`DROP OWNED BY ${user}`), first.name);
      await withAdmin((db) => db.execute(sql`DROP ROLE ${user}`));
    }
  });
});

/** The number of migrations in the collector schema. */
function migrationCount(): number {
  return (JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")) as { entries: object[] })
    .entries.length;
}

/** A copy of the collector migrations with `statements` added as a later migration named `tag`. */
function migrationsWith(tag: string, statements: string[]): string {
  const folder = mkdtempSync(join(tmpdir(), "bovie-migrations-"));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: object[] };
  journal.entries.push({ idx: journal.entries.length, version: "7", when: Date.now(), tag, breakpoints: true });
  writeFileSync(journalPath, JSON.stringify(journal));
  writeFileSync(join(folder, `${tag}.sql`), statements.join("\n--> statement-breakpoint\n"));
  return folder;
}

describeWithPostgres("collector migrations", () => {
  // The hyphen needs identifier quoting in CREATE DATABASE.
  let name = "";
  afterEach(async () => {
    await dropDatabase(name);
  });
  const missingDatabase = (): DatabaseConfig => {
    name = `bovie-test-${randomUUID().replaceAll("-", "")}`;
    return { ...adminConfig(), database: name };
  };

  test("migration creates a missing database", async () => {
    const started = performance.now();
    await upgrade(missingDatabase(), { waitTimeout: 20 });
    expect(performance.now() - started).toBeLessThan(20_000);
    expect(
      await withAdmin((db) =>
        db.execute(sql`SELECT pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = ${name}`),
      ),
    ).toEqual([{ encoding: "UTF8" }]);
    expect(await withAdmin((db) => db.$count(offers), name)).toBe(0);
  });

  test("migrations run once and later migrations are added", async () => {
    const config = missingDatabase();
    await upgrade(config);
    await upgrade(config);
    await upgradeSchema(config, migrationsWith("9999_later", ["CREATE TABLE later (id integer PRIMARY KEY)"]));
    const applied = sql`SELECT COUNT(*)::int AS n FROM drizzle.__drizzle_migrations`;
    expect(await withAdmin((db) => db.execute(applied), name)).toEqual([{ n: migrationCount() + 1 }]);
    expect(await withAdmin((db) => db.execute(sql`SELECT COUNT(*)::int AS n FROM later`), name)).toEqual([{ n: 0 }]);
  });

  test("concurrent migrations apply each migration once", async () => {
    const config = missingDatabase();
    await upgrade(config);
    const later = migrationsWith("9999_later", ["CREATE TABLE later (id integer PRIMARY KEY)"]);
    await Promise.all(Array.from({ length: 4 }, () => upgradeSchema(config, later)));
    const applied = sql`SELECT COUNT(*)::int AS n FROM drizzle.__drizzle_migrations`;
    expect(await withAdmin((db) => db.execute(applied), name)).toEqual([{ n: migrationCount() + 1 }]);
  });

  test("a failed migration changes nothing and is not retried", async () => {
    const config = missingDatabase();
    const started = performance.now();
    const broken = migrationsWith("9999_broken", ["CREATE TABLE partial (id integer)", "CREATE TABLE ("]);
    await expect(upgradeSchema(config, broken, { waitTimeout: 10 })).rejects.toHaveProperty(
      "cause.message",
      expect.stringMatching(/syntax/),
    );
    expect(performance.now() - started).toBeLessThan(2_000);
    // Migrations run in one transaction, so not even the first migration stays.
    expect(
      await withAdmin(
        (db) => db.execute(sql`SELECT to_regclass('offers') AS offers, to_regclass('partial') AS partial`),
        name,
      ),
    ).toEqual([{ offers: null, partial: null }]);
  });
});
