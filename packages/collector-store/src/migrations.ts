/**
 * Migrate a collector database. drizzle-kit generates the migrations in `./drizzle` from
 * `./schema.ts`; the migrate command's bundle finds them in a `drizzle` folder beside it.
 */
import { fileURLToPath } from "node:url";
import type { DatabaseConfig } from "@bovie/postgres-common";
import { upgradeSchema } from "@bovie/postgres-common/migrate";

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("./drizzle", import.meta.url));

/** Migrate the collector database in `config` to the latest migration. */
export function upgrade(config: DatabaseConfig, options: { waitTimeout?: number } = {}): Promise<void> {
  return upgradeSchema(config, MIGRATIONS_FOLDER, options);
}
