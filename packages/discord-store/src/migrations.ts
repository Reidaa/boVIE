/**
 * The Discord schema history: the inbox of received events and the queued messages.
 * Add a migration at the end of the list; never change one that has run.
 */
import type { DatabaseConfig } from "@bovie/postgres-common";
import { type Migration, upgradeSchema } from "@bovie/postgres-common/migrate";

export const MIGRATIONS: Migration[] = [
  {
    // The inbox of received events and the retryable deliveries.
    revision: "0001_initial",
    statements: [
      `CREATE TABLE inbox (
        event_id uuid PRIMARY KEY,
        payload jsonb NOT NULL,
        received_at timestamptz NOT NULL
      )`,
      `CREATE TABLE deliveries (
        event_id uuid PRIMARY KEY,
        payload jsonb NOT NULL,
        attempts integer NOT NULL,
        available_at timestamptz NOT NULL,
        claim_token uuid,
        lease_until timestamptz,
        completed_at timestamptz
      )`,
      "CREATE INDEX deliveries_available_at ON deliveries (available_at) WHERE completed_at IS NULL",
    ],
  },
];

/** Migrate the Discord database in `config` to the latest revision. */
export function upgrade(config: DatabaseConfig, options: { waitTimeout?: number } = {}): Promise<void> {
  return upgradeSchema(config, MIGRATIONS, options);
}
