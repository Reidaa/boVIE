/**
 * The collector schema history. Each collector owns a separate database with this schema.
 * Add a migration at the end of the list; never change one that has run.
 */
import type { DatabaseConfig } from "@bovie/postgres-common";
import { type Migration, upgradeSchema } from "@bovie/postgres-common/migrate";

export const MIGRATIONS: Migration[] = [
  {
    // Published offers, and scan checkpoints with the last time each scan returned results.
    revision: "0001_initial",
    statements: [
      `CREATE TABLE offers (
        source_offer_id varchar(255) PRIMARY KEY,
        observed_at timestamptz NOT NULL,
        event_id uuid NOT NULL UNIQUE,
        payload jsonb NOT NULL,
        content_hash char(64) NOT NULL,
        last_seen_at timestamptz NOT NULL
      )`,
      `CREATE TABLE checkpoints (
        scan varchar(64) PRIMARY KEY,
        "offset" integer NOT NULL,
        results_seen_at timestamptz
      )`,
    ],
  },
];

/** Migrate the collector database in `config` to the latest revision. */
export function upgrade(config: DatabaseConfig, options: { waitTimeout?: number } = {}): Promise<void> {
  return upgradeSchema(config, MIGRATIONS, options);
}
