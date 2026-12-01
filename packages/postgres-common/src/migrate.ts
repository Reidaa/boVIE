/**
 * Run an owner's migrations on its database. Each store package lists its migrations and
 * calls `upgradeSchema` from its `*-store-migrate` command.
 *
 * The `schema_migrations` table records each applied revision. One transaction applies, in
 * list order, the migrations that it does not record yet; an advisory lock serializes runs.
 */
import { logger } from "@bovie/cli-common";
import { createPool, type DatabaseConfig, type Pool } from "./index.ts";

/** One schema revision: SQL statements that run in order. */
export interface Migration {
  revision: string;
  statements: string[];
}

/** PostgreSQL error codes for a missing database, and for one that already exists. */
const UNKNOWN_DATABASE = "3D000";
const DUPLICATE_DATABASE = "42P04";

function hasCode(error: unknown, code: string): boolean {
  return (error as { code?: string } | null)?.code === code;
}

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
      if (hasCode(error, UNKNOWN_DATABASE) || remaining <= 0) {
        throw error;
      }
      await clock.sleep(Math.min(2, remaining));
    }
  }
}

/** A one-connection pool that has answered a query. */
async function openReady(config: DatabaseConfig): Promise<Pool> {
  const pool = createPool(config, { max: 1 });
  try {
    await pool`SELECT 1`;
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

/** Create the configured database, connected to the server's `postgres` database. */
export async function createDatabase(config: DatabaseConfig): Promise<void> {
  const server = createPool({ ...config, database: "postgres" }, { max: 1 });
  try {
    await server`CREATE DATABASE ${server(config.database)}`;
    logger.info("Created database %s", config.database);
  } catch (error) {
    // Another run created it first.
    if (!hasCode(error, DUPLICATE_DATABASE)) {
      throw error;
    }
  } finally {
    await server.end();
  }
}

async function connect(config: DatabaseConfig, timeout: number): Promise<Pool> {
  try {
    return await waitForDatabase(() => openReady(config), timeout);
  } catch (error) {
    if (!hasCode(error, UNKNOWN_DATABASE)) {
      throw error;
    }
  }
  await createDatabase(config);
  return openReady(config);
}

/** Apply the migrations that the database has not recorded, and record each one. */
export async function applyMigrations(pool: Pool, migrations: Migration[]): Promise<void> {
  await pool.begin(async (sql) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('schema_migrations'))`;
    await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
      revision text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
    const applied = new Set((await sql`SELECT revision FROM schema_migrations`).map((row) => row.revision as string));
    for (const migration of migrations.filter(({ revision }) => !applied.has(revision))) {
      logger.info("Applying migration %s", migration.revision);
      for (const statement of migration.statements) {
        await sql.unsafe(statement);
      }
      await sql`INSERT INTO schema_migrations (revision) VALUES (${migration.revision})`;
    }
  });
}

/**
 * Migrate the configured database to its latest revision. Creates the database first when it
 * is missing. Waits up to `waitTimeout` seconds for the server; migration errors are not retried.
 */
export async function upgradeSchema(
  config: DatabaseConfig,
  migrations: Migration[],
  { waitTimeout = 0 }: { waitTimeout?: number } = {},
): Promise<void> {
  const pool = await connect(config, waitTimeout);
  try {
    await applyMigrations(pool, migrations);
  } finally {
    await pool.end();
  }
}
