/**
 * The `discord-intake` command. `main.ts` calls `main(process.argv)`.
 *
 * It runs until SIGTERM or SIGINT, or with `--once` until no message is available. On a
 * signal, it finishes the current message, then closes NATS and ends the PostgreSQL pool.
 */
import { configureLogging, loadDotEnv } from "@bovie/cli-common";
import { createPool, loadDatabaseConfig } from "@bovie/postgres-common";
import { connect } from "@bovie/nats-client";
import { Command } from "commander";
import { consume } from "./intake.ts";
import { stopOnSignals } from "@bovie/cli-common/shutdown";

/** Parse `argv` (as in `process.argv`) and run the service. */
export async function main(argv: string[]): Promise<void> {
  loadDotEnv();
  const program = new Command("discord-intake")
    .description("Commit events and pending Discord deliveries before acknowledging NATS.")
    .option("--once", "Drain currently available messages and exit.")
    .action(async ({ once = false }: { once?: boolean }, command: Command) => {
      configureLogging();
      const pool = createPool(loadDatabaseConfig());
      let drained: boolean;
      try {
        using stop = stopOnSignals("message");
        const nc = await connect();
        try {
          drained = await consume(nc, pool, { once, signal: stop.signal });
        } finally {
          await nc.close();
        }
      } finally {
        await pool.end();
      }
      if (!drained) {
        command.error("Error: Ingestion failed; message retained");
      }
    });
  await program.parseAsync(argv);
}
