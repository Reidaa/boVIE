import { randomUUID } from "node:crypto";
import { upgrade as upgradeDiscord } from "@bovie/discord-store/migrations";
import type { OfferEvent } from "@bovie/offer-events";
import { contentHash } from "@bovie/offer-events";
import { createPool, type DatabaseConfig } from "@bovie/postgres-common";
import { upgradeSchema } from "@bovie/postgres-common/migrate";
import {
  adminConfig,
  describeWithPostgres,
  dropDatabase,
  sampleEvent,
  testDatabases,
  withAdmin,
} from "@bovie/test-support";
import { afterEach, expect, test } from "vitest";
import { recordPage, requireRecentResults, SourceSilent, seen } from "../src/index.ts";
import { MIGRATIONS, upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

describeWithPostgres("collector store", () => {
  test("recorded offers keep content hash and sightings", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await recordPage(pool, [discovered], [discovered.source_offer_id], "scan", 1);
    await recordPage(pool, [discovered, sampleEvent("abc")], ["ABC", "abc"], "scan", 2);
    expect(await seen(pool, "ABC")).toBe(true);
    expect(await seen(pool, "abc")).toBe(true);
    expect(await pool`SELECT * FROM offers`).toHaveLength(2);
    const [offer] = await pool`SELECT * FROM offers WHERE source_offer_id = 'ABC'`;
    expect(offer?.event_id).toBe(discovered.event_id);
    expect(offer?.content_hash).toBe(contentHash(discovered.offer));
    expect(offer?.observed_at).toEqual(discovered.observed_at);
    expect(offer?.payload).toMatchObject({ event_id: discovered.event_id, source_offer_id: "ABC" });
    const firstSighting = offer?.last_seen_at as Date;
    const [checkpoint] = await pool`SELECT * FROM checkpoints WHERE scan = 'scan'`;
    expect(checkpoint?.offset).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordPage(pool, [], ["ABC", "unrecorded"], "scan", 3);
    const [later] = await pool`SELECT last_seen_at FROM offers WHERE source_offer_id = 'ABC'`;
    expect((later!.last_seen_at as Date).getTime()).toBeGreaterThan(firstSighting.getTime());
    expect(await seen(pool, "unrecorded")).toBe(false);
  });

  test("a failed page rolls back offers and checkpoint", async () => {
    const { pool } = await createDatabase(upgrade);
    function* brokenEvents(): Generator<OfferEvent> {
      yield sampleEvent();
      throw new Error("interrupted");
    }
    await expect(recordPage(pool, brokenEvents(), [], "scan", 1)).rejects.toThrow("interrupted");
    expect(await pool`SELECT * FROM offers`).toHaveLength(0);
    expect(await pool`SELECT * FROM checkpoints`).toHaveLength(0);
  });

  test("concurrent recording keeps one offer", async () => {
    const { pool } = await createDatabase(upgrade);
    await Promise.all(Array.from({ length: 4 }, () => recordPage(pool, [sampleEvent()], ["ABC"], "scan", 1)));
    expect(await pool`SELECT * FROM offers`).toHaveLength(1);
  });

  test("a scan without results fails the run", async () => {
    const { pool } = await createDatabase(upgrade);
    await expect(requireRecentResults(pool, "scan")).rejects.toThrow(SourceSilent);
    await recordPage(pool, [], [], "scan", 1);
    await expect(requireRecentResults(pool, "scan")).rejects.toThrow("not returned any results yet");
    await recordPage(pool, [], ["ABC"], "scan", 2);
    await expect(requireRecentResults(pool, "scan")).resolves.toBeUndefined();
    // An empty page keeps the last time the scan returned results.
    await recordPage(pool, [], [], "scan", 3);
    await expect(requireRecentResults(pool, "scan")).resolves.toBeUndefined();
    await pool`UPDATE checkpoints SET results_seen_at = now() - interval '13 hours'`;
    await expect(requireRecentResults(pool, "scan")).rejects.toThrow("no results since");
  });

  test.each([0, 1, 2])("a domain's role cannot connect to other domains (owner %i)", async (owner) => {
    const domains = [
      [await createDatabase(upgrade), "offers"],
      [await createDatabase(upgrade), "offers"],
      [await createDatabase(upgradeDiscord), "inbox"],
    ] as const;
    const [first, ownTable] = domains[owner] as (typeof domains)[number];
    const user = `bovie_test_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const password = randomUUID();
    // Like deploy/postgres-init.sql: only the owner's role may connect to its database.
    await withAdmin(async (sql) => {
      await sql`CREATE ROLE ${sql(user)} LOGIN PASSWORD ${sql.unsafe(`'${password}'`)}`;
      for (const [database] of domains) {
        await sql`REVOKE CONNECT ON DATABASE ${sql(database.name)} FROM PUBLIC`;
      }
      await sql`GRANT CONNECT ON DATABASE ${sql(first.name)} TO ${sql(user)}`;
    });
    await withAdmin((sql) => sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${sql(user)}`, first.name);
    try {
      for (const [index, [database]] of domains.entries()) {
        const restricted = createPool({ ...database.config, user, password }, { max: 1 });
        try {
          if (index === owner) {
            expect(await restricted`SELECT COUNT(*)::int AS n FROM ${restricted(ownTable)}`).toEqual([{ n: 0 }]);
          } else {
            await expect(restricted`SELECT 1`).rejects.toThrow(/permission denied/);
          }
        } finally {
          await restricted.end();
        }
      }
    } finally {
      await withAdmin((sql) => sql`DROP OWNED BY ${sql(user)}`, first.name);
      await withAdmin((sql) => sql`DROP ROLE ${sql(user)}`);
    }
  });
});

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
      await withAdmin(
        (sql) => sql`SELECT pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = ${name}`,
      ),
    ).toEqual([{ encoding: "UTF8" }]);
    expect(await withAdmin((sql) => sql`SELECT COUNT(*)::int AS n FROM offers`, name)).toEqual([{ n: 0 }]);
  });

  test("migrations run once and later migrations are added", async () => {
    const config = missingDatabase();
    await upgrade(config);
    await upgrade(config);
    const later = { revision: "9999_later", statements: ["CREATE TABLE later (id integer PRIMARY KEY)"] };
    await upgradeSchema(config, [...MIGRATIONS, later]);
    expect(await withAdmin((sql) => sql`SELECT revision FROM schema_migrations ORDER BY revision`, name)).toEqual(
      [...MIGRATIONS, later].map(({ revision }) => ({ revision })),
    );
    expect(await withAdmin((sql) => sql`SELECT COUNT(*)::int AS n FROM later`, name)).toEqual([{ n: 0 }]);
  });

  test("a failed migration changes nothing and is not retried", async () => {
    const config = missingDatabase();
    const started = performance.now();
    const broken = { revision: "9999_broken", statements: ["CREATE TABLE partial (id integer)", "CREATE TABLE ("] };
    await expect(upgradeSchema(config, [...MIGRATIONS, broken], { waitTimeout: 10 })).rejects.toThrow(/syntax/);
    expect(performance.now() - started).toBeLessThan(2_000);
    // Migrations run in one transaction, so not even the first migration stays.
    expect(
      await withAdmin((sql) => sql`SELECT to_regclass('offers') AS offers, to_regclass('partial') AS partial`, name),
    ).toEqual([{ offers: null, partial: null }]);
  });
});
