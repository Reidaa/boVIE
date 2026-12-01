/**
 * Test fixtures shared by the packages' test suites.
 *
 * Database tests run only when POSTGRES_TEST_ADMIN_URL points at a disposable PostgreSQL
 * server; wrap them in `describeWithPostgres`. Never point it at an application database.
 */
import { randomUUID } from "node:crypto";
import { createPool, type DatabaseConfig, type Pool, parseDatabaseUrl } from "@bovie/postgres-common";
import { createOfferEvent, type OfferEvent, type OfferEventInput } from "@bovie/offer-events";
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
export async function withAdmin<T>(work: (sql: Pool) => Promise<T>, database?: string): Promise<T> {
  const config = adminConfig();
  const sql = createPool({ ...config, database: database ?? config.database }, { max: 1 });
  try {
    return await work(sql);
  } finally {
    await sql.end();
  }
}

/** Drop `name`, closing any connection that is still open to it. */
export function dropDatabase(name: string): Promise<unknown> {
  return withAdmin((sql) => sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`);
}

export interface TestDatabase {
  name: string;
  config: DatabaseConfig;
  pool: Pool;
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
      await database.pool.end();
      await dropDatabase(database.name);
    }
  });
  return async function create(upgrade: (config: DatabaseConfig) => Promise<void>): Promise<TestDatabase> {
    const name = `bovie_test_${randomUUID().replaceAll("-", "")}`;
    await withAdmin((sql) => sql`CREATE DATABASE ${sql(name)}`);
    const config = { ...adminConfig(), database: name };
    const database = { name, config, pool: createPool(config) };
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
