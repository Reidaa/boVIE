/**
 * The `discord-notifier` command. `main.ts` calls `main(process.argv)`.
 *
 * It runs until SIGTERM or SIGINT, or with `--once` until no message is available. On a
 * signal, it finishes the current message, then closes NATS and closes the database.
 */
import { configureLogging, loadDotEnv, logger } from "@bovie/cli-common";
import { pause, stopOnSignals } from "@bovie/cli-common/shutdown";
import { connect } from "@bovie/nats-client";
import { loadDatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { Command } from "commander";
import { consume } from "./notifier.ts";

/** Parse `argv` (as in `process.argv`) and run the service. */
export async function main(argv: string[]): Promise<void> {
  loadDotEnv();
  const program = new Command("discord-notifier")
    .description("Post each new offer from NATS to Discord, then acknowledge it.")
    .option("--once", "Drain currently available messages and exit.")
    .action(async ({ once = false }: { once?: boolean }, command: Command) => {
      configureLogging();
      const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
      if (!webhookUrl) {
        // PR environments have no webhook: Railway does not copy sealed variables.
        // Offers stay in the stream, and exiting cleanly stops Railway from restarting.
        logger.warn("DISCORD_WEBHOOK_URL is not set; Discord delivery is off");
        return;
      }
      const db = openDatabase(loadDatabaseConfig());
      let drained: boolean;
      try {
        using stop = stopOnSignals("message");
        const discord = { webhookUrl, fetch, sleep: (seconds: number) => pause(seconds, stop.signal) };
        const nc = await connect();
        try {
          drained = await consume(nc, db, discord, { once, signal: stop.signal });
        } finally {
          await nc.close();
        }
      } finally {
        await db.$client.end();
      }
      if (!drained) {
        command.error("Error: Notification failed; message retained");
      }
    });
  await program.parseAsync(argv);
}
