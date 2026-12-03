/**
 * Run an owner's migrations on its database. Each store package generates its migrations
 * with drizzle-kit and calls `upgradeSchema` from its `*-store-migrate` command.
 *
 * Drizzle's `drizzle.__drizzle_migrations` table records each applied migration. One
 * transaction applies the migrations that it does not record yet; an advisory lock
 * serializes runs, because services that share a database migrate it at the same time.
 */
import { logger } from "@bovie/cli-common";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { type Database, type DatabaseConfig, openDatabase, postgresCode } from "./index.ts";

/** PostgreSQL error codes for a missing database, and for one that already exists. */
const UNKNOWN_DATABASE = "3D000";
const DUPLICATE_DATABASE = "42P04";

/** Monotonic seconds and a pause, replaced in tests. */
export interface Clock {
  now(): number;
  sleep(seconds: number): Promise<void>;
}

const realClock: Clock = {
  now: () => performance.now() / 1000,
  sleep: (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
};

/**
 * Call `connect` until it succeeds or `timeout` seconds pass, pausing up to 2 s in between.
 * A missing database means the server is up; that error is thrown at once.
 */
export async function waitForDatabase<C>(connect: () => Promise<C>, timeout: number, clock = realClock): Promise<C> {
  const deadline = clock.now() + timeout;
  while (true) {
    try {
      return await connect();
    } catch (error) {
      const remaining = deadline - clock.now();
      if (postgresCode(error) === UNKNOWN_DATABASE || remaining <= 0) {
        throw error;
      }
      await clock.sleep(Math.min(2, remaining));
    }
  }
}

/** A one-connection database that has answered a query. */
async function openReady(config: DatabaseConfig): Promise<Database> {
  const db = openDatabase(config, { max: 1 });
  try {
    await db.execute(sql`SELECT 1`);
    return db;
  } catch (error) {
    await db.$client.end();
    throw error;
  }
}

/** Create the configured database, connected to the server's `postgres` database. */
export async function createDatabase(config: DatabaseConfig): Promise<void> {
  const server = openDatabase({ ...config, database: "postgres" }, { max: 1 });
  try {
    await server.execute(sql`CREATE DATABASE ${sql.identifier(config.database)}`);
    logger.info("Created database %s", config.database);
  } catch (error) {
    // Another run created it first.
    if (postgresCode(error) !== DUPLICATE_DATABASE) {
      throw error;
    }
  } finally {
    await server.$client.end();
  }
}

async function connect(config: DatabaseConfig, timeout: number): Promise<Database> {
  try {
    return await waitForDatabase(() => openReady(config), timeout);
  } catch (error) {
    if (postgresCode(error) !== UNKNOWN_DATABASE) {
      throw error;
    }
  }
  await createDatabase(config);
  return openReady(config);
}

/**
 * Migrate the configured database to the latest migration in `migrationsFolder`, a drizzle-kit
 * output folder. Creates the database first when it is missing. Waits up to `waitTimeout`
 * seconds for the server; migration errors are not retried.
 */
export async function upgradeSchema(
  config: DatabaseConfig,
  migrationsFolder: string,
  { waitTimeout = 0 }: { waitTimeout?: number } = {},
): Promise<void> {
  // One connection, so the session lock covers the migration transaction.
  const db = await connect(config, waitTimeout);
  try {
    await db.execute(sql`SELECT pg_advisory_lock(hashtext('drizzle_migrations'))`);
    await migrate(db, { migrationsFolder });
  } finally {
    await db.$client.end();
  }
}
