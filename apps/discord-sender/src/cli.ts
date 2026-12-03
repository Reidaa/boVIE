/**
 * The `discord-sender` command. `main.ts` calls `main(process.argv)`.
 *
 * It runs until SIGTERM or SIGINT, or with `--once` until no delivery is pending. On a
 * signal, it finishes the current delivery, then closes the database.
 */
import { configureLogging, loadDotEnv, logger } from "@bovie/cli-common";
import { stopOnSignals } from "@bovie/cli-common/shutdown";
import { loadDatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { Command } from "commander";
import { deliverPending } from "./delivery.ts";

/** Parse `argv` (as in `process.argv`) and run the service. */
export async function main(argv: string[]): Promise<void> {
  loadDotEnv();
  const program = new Command("discord-sender")
    .description("Send queued Discord messages using only Discord database credentials.")
    .option("--once", "Drain currently available deliveries and exit.")
    .action(async ({ once = false }: { once?: boolean }, command: Command) => {
      configureLogging();
      const webhook = process.env.DISCORD_WEBHOOK_URL;
      if (!webhook) {
        // PR environments have no webhook: Railway does not copy sealed variables.
        // Messages stay queued, and exiting cleanly stops Railway from restarting.
        logger.warn("DISCORD_WEBHOOK_URL is not set; Discord delivery is off");
        return;
      }
      const db = openDatabase(loadDatabaseConfig());
      let drained: boolean;
      try {
        using stop = stopOnSignals("delivery");
        drained = await deliverPending(db, fetch, webhook, { once, signal: stop.signal });
      } finally {
        await db.$client.end();
      }
      if (!drained) {
        command.error("Error: Delivery failed; pending work retained");
      }
    });
  await program.parseAsync(argv);
}
