/**
 * Test fixtures shared by the packages' test suites.
 *
 * Database tests run only when POSTGRES_TEST_ADMIN_URL points at a disposable PostgreSQL
 * server; wrap them in `describeWithPostgres`. Never point it at an application database.
 */
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOfferEvent,
  type OfferEvent,
  type OfferEventInput,
  type OfferPayload,
  toPayload,
} from "@bovie/offer-events";
import { type Database, type DatabaseConfig, openDatabase, parseDatabaseUrl } from "@bovie/postgres-common";
import { sql } from "drizzle-orm";
import { afterEach, describe } from "vitest";

const ADMIN_URL = process.env.POSTGRES_TEST_ADMIN_URL;

/** A `describe` that reports its tests as skipped without a disposable PostgreSQL server. */
export const describeWithPostgres = describe.skipIf(!ADMIN_URL);

/** The disposable server's administrator account. */
export function adminConfig(): DatabaseConfig {
  if (!ADMIN_URL) {
    throw new Error("Set POSTGRES_TEST_ADMIN_URL to a disposable PostgreSQL server");
  }
  return parseDatabaseUrl(ADMIN_URL);
}

/** Run `work` as the administrator, connected to `database` (by default the admin URL's). */
export async function withAdmin<T>(work: (db: Database) => Promise<T>, database?: string): Promise<T> {
  const config = adminConfig();
  const db = openDatabase({ ...config, database: database ?? config.database }, { max: 1 });
  try {
    return await work(db);
  } finally {
    await db.$client.end();
  }
}

/** Drop `name`, closing any connection that is still open to it. */
export function dropDatabase(name: string): Promise<unknown> {
  return withAdmin((db) => db.execute(sql`DROP DATABASE IF EXISTS ${sql.identifier(name)} WITH (FORCE)`));
}

export interface TestDatabase {
  name: string;
  config: DatabaseConfig;
  db: Database;
}

/**
 * Register cleanup for the calling test file and return a factory of databases, each one
 * migrated with a store's `upgrade`. Each database gets a unique name and is dropped after
 * each test.
 */
export function testDatabases() {
  const created: TestDatabase[] = [];
  afterEach(async () => {
    for (const database of created.splice(0)) {
      await database.db.$client.end();
      await dropDatabase(database.name);
    }
  });
  return async function create(upgrade: (config: DatabaseConfig) => Promise<void>): Promise<TestDatabase> {
    const name = `bovie_test_${randomUUID().replaceAll("-", "")}`;
    await withAdmin((db) => db.execute(sql`CREATE DATABASE ${sql.identifier(name)}`));
    const config = { ...adminConfig(), database: name };
    const database = { name, config, db: openDatabase(config) };
    created.push(database);
    await upgrade(config);
    return database;
  };
}

/** A valid Business France discovery for offer `offerId`, with `changes` applied. */
export function sampleEvent(offerId = "ABC", changes: Partial<OfferEventInput> = {}): OfferEvent {
  return createOfferEvent({
    type: "discovered",
    source: "business_france",
    source_offer_id: offerId,
    observed_at: new Date(),
    offer: {
      title: "Engineer",
      organization: "Example",
      country: "France",
      city: "Paris",
      url: "https://example.com/jobs/abc",
    },
    ...changes,
  });
}

/**
 * Countries as offers stored them before collectors sent ISO codes, and the code that the
 * event parser, and so each store's migration, reads from each one.
 */
export const LEGACY_COUNTRIES: Readonly<Record<string, string>> = {
  CANADA: "CA",
  "ETATS-UNIS": "US",
  "États-Unis": "US",
  ISRAEL: "IL",
  " fr ": "FR",
  // JavaScript's trim removes a non-breaking space; PostgreSQL's does not.
  "CA\u00a0": "CA",
  AN: "AN",
  XX: "",
  "N/A": "",
};

/**
 * The stored payload of `sampleEvent(offerId)` with `country` as written before collectors sent
 * ISO codes, such as "CANADA". Migration tests insert it into a database at an older schema.
 */
export function legacyPayload(offerId: string, country: string): OfferPayload {
  const payload = toPayload(sampleEvent(offerId));
  return { ...payload, offer: { ...payload.offer, country } };
}

/**
 * A copy of the drizzle-kit `migrationsFolder` that ends with the migration named `tag`.
 * Migration tests upgrade a database with it to get an older schema, then with the real folder.
 */
export function migrationsUpTo(migrationsFolder: string, tag: string): string {
  const folder = mkdtempSync(join(tmpdir(), "bovie-migrations-"));
  cpSync(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const last = journal.entries.findIndex((entry) => entry.tag === tag);
  if (last < 0) {
    throw new Error(`No migration named ${tag}`);
  }
  journal.entries = journal.entries.slice(0, last + 1);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}
