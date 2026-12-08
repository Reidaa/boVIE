import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upgrade as upgradeDiscord } from "@bovie/discord-store/migrations";
import type { OfferEvent } from "@bovie/offer-events";
import { contentHash, type OfferPayload, parseOfferEvent, toPayload } from "@bovie/offer-events";
import { type DatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { upgradeSchema } from "@bovie/postgres-common/migrate";
import {
  adminConfig,
  describeWithPostgres,
  dropDatabase,
  LEGACY_COUNTRIES,
  legacyPayload,
  migrationsUpTo,
  sampleEvent,
  testDatabases,
  withAdmin,
} from "@bovie/test-support";
import { eq, sql } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { checkpoints, offers, publishPage, requireRecentResults, SourceSilent, seen } from "../src/index.ts";
import { MIGRATIONS_FOLDER, upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

/** A publisher for pages whose publishing the test does not check. */
const ignore = async () => {};

/** A row of the offers table for `payload`, with a content hash that no offer has. */
function offerRow(payload: OfferPayload) {
  return {
    sourceOfferId: payload.source_offer_id,
    observedAt: new Date(payload.observed_at),
    eventId: payload.event_id,
    payload,
    contentHash: "0".repeat(64),
    lastSeenAt: new Date(),
  };
}

describeWithPostgres("collector store", () => {
  const upgradeToInitial = (config: DatabaseConfig) =>
    upgradeSchema(config, migrationsUpTo(MIGRATIONS_FOLDER, "0000_initial"));

  test("stored countries become the codes that the event parser reads", async () => {
    const { db, config } = await createDatabase(upgradeToInitial);
    for (const [index, country] of Object.keys(LEGACY_COUNTRIES).entries()) {
      await db.insert(offers).values(offerRow(legacyPayload(`offer-${index}`, country)));
    }
    await upgrade(config);
    const rows = await db.execute<{ id: string; country: string }>(
      sql`SELECT source_offer_id AS id, payload->'offer'->>'country' AS country FROM offers ORDER BY 1`,
    );
    expect(rows.map((row) => row.country)).toEqual(Object.values(LEGACY_COUNTRIES));
    const parsed = Object.keys(LEGACY_COUNTRIES).map(
      (country) => parseOfferEvent(JSON.stringify(legacyPayload("ABC", country))).offer.locations[0].country,
    );
    expect(parsed).toEqual(Object.values(LEGACY_COUNTRIES));
  });

  test.each([
    [" N/A ", ""],
    // JavaScript's \s matches a non-breaking space and an em space; PostgreSQL's may not.
    ["New\u00a0York\u2003", "New York"],
  ])(
    "a migrated offer in city %j gets the payload and content hash that the event parser gives",
    async (city, cleaned) => {
      const { db, config } = await createDatabase(upgradeToInitial);
      const legacy = legacyPayload("ABC", "Côte d'Ivoire");
      const payload = {
        ...legacy,
        offer: {
          ...legacy.offer,
          // Characters that JSON escapes, or that need more than one UTF-16 unit.
          title: 'Ingénieur "R&D"\n\t\u0001 \\ 😀',
          city,
          fields: [
            { name: "Lieu", value: "Abidjan", inline: false },
            { name: "Pays", value: "Côte d'Ivoire", inline: true },
          ],
        },
      };
      await db.insert(offers).values(offerRow(payload));
      await upgrade(config);
      const [row] = await db.select().from(offers);
      const parsed = parseOfferEvent(JSON.stringify(payload));
      expect(row?.payload).toEqual(toPayload(parsed));
      expect(row?.payload.offer).toMatchObject({ country: "CI", city: cleaned });
      expect(row?.contentHash).toBe(contentHash(parsed.offer));
    },
  );

  test("a migrated offer with several places gets each place and the content hash that the event parser gives", async () => {
    const { db, config } = await createDatabase(upgradeToInitial);
    const legacy = legacyPayload("ABC", "CANADA");
    const payload = {
      ...legacy,
      offer: {
        ...legacy.offer,
        locations: [
          { country: "CANADA", city: "Paris" },
          { country: "États-Unis", city: "New\u00a0York" },
          { country: "N/A", city: "N/A" },
        ],
      },
    };
    await db.insert(offers).values(offerRow(payload));
    await upgrade(config);
    const [row] = await db.select().from(offers);
    const parsed = parseOfferEvent(JSON.stringify(payload));
    expect(row?.payload).toEqual(toPayload(parsed));
    expect(row?.payload.offer.locations).toEqual([
      { country: "CA", city: "Paris" },
      { country: "US", city: "New York" },
      { country: "", city: "" },
    ]);
    expect(row?.contentHash).toBe(contentHash(parsed.offer));
  });

  test.each(["CANADA", "XX"])("the database refuses the country %j", async (country) => {
    const { db } = await createDatabase(upgrade);
    await expect(db.insert(offers).values(offerRow(legacyPayload("ABC", country)))).rejects.toHaveProperty(
      "cause.code",
      "23514",
    );
  });

  test.each([
    ["no country", (offer: OfferPayload["offer"]) => ({ ...offer, country: undefined })],
    [
      "an unknown country in a second place",
      (offer: OfferPayload["offer"]) => ({
        ...offer,
        locations: [
          { country: offer.country, city: offer.city },
          { country: "XX", city: "" },
        ],
      }),
    ],
    [
      "no country in a second place",
      (offer: OfferPayload["offer"]) => ({
        ...offer,
        locations: [{ country: offer.country, city: offer.city }, { city: "Madrid" }],
      }),
    ],
  ])("the database refuses an offer with %s", async (_, change) => {
    const { db } = await createDatabase(upgrade);
    const payload = toPayload(sampleEvent());
    const changed = { ...payload, offer: change(payload.offer) } as OfferPayload;
    await expect(db.insert(offers).values(offerRow(changed))).rejects.toHaveProperty("cause.code", "23514");
  });

  test("recorded offers keep content hash and sightings", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await publishPage(db, ignore, {
      events: [discovered],
      observed: [discovered.source_offer_id],
      scan: "scan",
    });
    await publishPage(db, ignore, {
      events: [discovered, sampleEvent("abc")],
      observed: ["ABC", "abc"],
      scan: "scan",
    });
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
    await new Promise((resolve) => setTimeout(resolve, 5));
    await publishPage(db, ignore, { events: [], observed: ["ABC", "unrecorded"], scan: "scan" });
    const [later] = await db
      .select({ lastSeenAt: offers.lastSeenAt })
      .from(offers)
      .where(eq(offers.sourceOfferId, "ABC"));
    expect(later!.lastSeenAt.getTime()).toBeGreaterThan(firstSighting.getTime());
    expect(await seen(db, "unrecorded")).toBe(false);
  });

  test("a page is recorded only after every event is published", async () => {
    const { db } = await createDatabase(upgrade);
    const published: OfferEvent[] = [];
    const loseSecondAck = async (event: OfferEvent) => {
      published.push(event);
      if (published.length === 2) {
        throw new Error("Lost publish acknowledgment");
      }
    };
    const page = {
      events: [sampleEvent("ABC"), sampleEvent("abc")],
      observed: ["ABC", "abc"],
      scan: "scan",
    };
    await expect(publishPage(db, loseSecondAck, page)).rejects.toThrow("Lost publish acknowledgment");
    expect(await db.$count(offers)).toBe(0);
    expect(await db.$count(checkpoints)).toBe(0);
    await publishPage(db, async (event) => void published.push(event), page);
    expect(published.map((event) => event.source_offer_id)).toEqual(["ABC", "abc", "ABC", "abc"]);
    expect(await db.$count(offers)).toBe(2);
  });

  test("a page that fails after its offers are written records none of them", async () => {
    const { db } = await createDatabase(upgrade);
    // The checkpoint insert runs last; a scan key longer than its varchar(64) column makes it fail.
    const page = { events: [sampleEvent("ABC")], observed: ["ABC"], scan: "s".repeat(65) };
    await expect(publishPage(db, ignore, page)).rejects.toThrow();
    expect(await db.$count(offers)).toBe(0);
    expect(await db.$count(checkpoints)).toBe(0);
  });

  test("an event that its page did not list is a programmer error and publishes nothing", async () => {
    const { db } = await createDatabase(upgrade);
    const published: OfferEvent[] = [];
    const page = { events: [sampleEvent("ABC"), sampleEvent("XYZ")], observed: ["ABC"], scan: "scan" };
    await expect(publishPage(db, async (event) => void published.push(event), page)).rejects.toThrow(/did not list/);
    expect(published).toEqual([]);
    expect(await db.$count(checkpoints)).toBe(0);
  });

  test("concurrent recording keeps one offer", async () => {
    const { db } = await createDatabase(upgrade);
    await Promise.all(
      Array.from({ length: 4 }, () =>
        publishPage(db, ignore, { events: [sampleEvent()], observed: ["ABC"], scan: "scan" }),
      ),
    );
    expect(await db.$count(offers)).toBe(1);
  });

  test("the previous release still writes checkpoints after the upgrade", async () => {
    // During a deploy, or after a rollback, the previous image runs against the upgraded
    // database. It still writes "offset", so the upgrade keeps the column (issue #96 drops it).
    const { db, config } = await createDatabase(upgradeToInitial);
    const previousRelease = (scan: string, offset: number) =>
      db.execute(sql`
        INSERT INTO checkpoints (scan, "offset", results_seen_at) VALUES (${scan}, ${offset}, now())
        ON CONFLICT (scan) DO UPDATE SET "offset" = excluded."offset",
          results_seen_at = COALESCE(excluded.results_seen_at, checkpoints.results_seen_at)`);
    await previousRelease("old", 20);
    await upgrade(config);
    await previousRelease("old", 40);
    await previousRelease("new", 20);
    await publishPage(db, ignore, { events: [], observed: ["ABC"], scan: "new" });
    await publishPage(db, ignore, { events: [], observed: ["ABC"], scan: "fresh" });
    await expect(requireRecentResults(db, "old")).resolves.toBeUndefined();
    await expect(requireRecentResults(db, "fresh")).resolves.toBeUndefined();
    expect(await db.$count(checkpoints)).toBe(3);
  });

  test("a scan without results fails the run", async () => {
    const { db } = await createDatabase(upgrade);
    await expect(requireRecentResults(db, "scan")).rejects.toThrow(SourceSilent);
    await publishPage(db, ignore, { events: [], observed: [], scan: "scan" });
    await expect(requireRecentResults(db, "scan")).rejects.toThrow("not returned any results yet");
    await publishPage(db, ignore, { events: [], observed: ["ABC"], scan: "scan" });
    await expect(requireRecentResults(db, "scan")).resolves.toBeUndefined();
    // An empty page keeps the last time the scan returned results.
    await publishPage(db, ignore, { events: [], observed: [], scan: "scan" });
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
