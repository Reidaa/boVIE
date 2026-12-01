/**
 * PostgreSQL connection settings and pools. Nothing here connects on import.
 *
 * An entrypoint calls `loadDatabaseConfig()` once, then `createPool(config)`, and ends the pool
 * before it exits. Libraries receive the pool as an argument and query it with postgres.js
 * tagged templates (`pool\`SELECT ...\``) or run a transaction with `pool.begin(...)`.
 */
import { inspect } from "node:util";
import { loadDotEnv, logger } from "@bovie/cli-common";
import postgres, { type Sql, type TransactionSql } from "postgres";

/** A postgres.js client. It holds a pool of connections and opens them on first use. */
export type Pool = Sql;

/** The client inside `pool.begin(...)`. It queries like a pool, inside the transaction. */
export type Transaction = TransactionSql;

/** Where and how to connect. Logs and JSON show the password as "***". */
export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export class InvalidDatabaseUrl extends Error {
  override name = "InvalidDatabaseUrl";
}

/**
 * Parse `postgres://user:password@host[:port]/database` (or `postgresql://`). The error never
 * contains the URL, which holds a password.
 */
export function parseDatabaseUrl(value: string): DatabaseConfig {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidDatabaseUrl("DATABASE_URL must be a PostgreSQL URL");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !database) {
    throw new InvalidDatabaseUrl("Use postgres://user:password@host/database");
  }
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    // A spread copy keeps these, so copies stay redacted too.
    toJSON() {
      return redacted(this);
    },
    [inspect.custom]() {
      return redacted(this);
    },
  } as DatabaseConfig;
}

function redacted({ host, port, user, database }: DatabaseConfig) {
  return { host, port, user, password: "***", database };
}

/** Read DATABASE_URL from the environment, after `.env`. */
export function loadDatabaseConfig(): DatabaseConfig {
  loadDotEnv();
  return parseDatabaseUrl(process.env.DATABASE_URL ?? "");
}

/**
 * A pool for `config` with at most `max` connections. Idle connections close after a minute,
 * before a proxy can drop them silently. Server notices go to the debug log.
 */
export function createPool(config: DatabaseConfig, { max = 10 }: { max?: number } = {}): Pool {
  return postgres({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    max,
    connect_timeout: 10,
    idle_timeout: 60,
    onnotice: (notice) => logger.debug("PostgreSQL notice: %s", notice.message),
  });
}
