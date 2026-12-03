/**
 * The `collector-workday` command. `main(argv)` loads `.env`, then parses the options.
 * Importing this module neither connects nor reads the environment.
 */
import { configureLogging, logger, numberOption, prepareEnvironment } from "@bovie/cli-common";
import { startRecording } from "@bovie/collector-store";
import { Publisher } from "@bovie/nats-client";
import { loadDatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { Command, Option } from "commander";
import { collect, loadBoards } from "./workday.ts";

/** A fresh program. Tests configure it, e.g. with `exitOverride()`, and pass it to `main`. */
export function createProgram(): Command {
  return new Command("collector-workday")
    .description("Discover new jobs on the configured Workday career sites.")
    .addOption(new Option("--boards <json>", "Required JSON list of boards to collect.").env("WORKDAY_BOARDS"))
    .addOption(
      new Option("--limit <integer>", "Maximum job postings to inspect per board.")
        .env("WORKDAY_LIMIT")
        .argParser(numberOption({ min: 1, integer: true }))
        .default(40),
    )
    .action(async ({ boards: boardsJson = "", limit }: { boards?: string; limit: number }, command: Command) => {
      configureLogging();
      // Fail on configuration before connecting to PostgreSQL or NATS.
      let boards: ReturnType<typeof loadBoards>;
      try {
        boards = loadBoards(boardsJson);
      } catch (error) {
        command.error(`Invalid value for WORKDAY_BOARDS: ${error instanceof Error ? error.message : error}`, {
          exitCode: 2,
          code: "collector-workday.invalidBoards",
        });
      }
      const db = openDatabase(loadDatabaseConfig());
      let failed = false;
      try {
        const recordingFetch = await startRecording(db, fetch);
        await using publisher = await Publisher.open();
        await collect(db, recordingFetch, (event) => publisher.publish(event), boards, { limit });
      } catch (error) {
        logger.error({ err: error }, "Workday collection failed");
        failed = true;
      } finally {
        await db.$client.end();
      }
      // After the database closes: `command.error` exits the process.
      if (failed) {
        command.error("Error: Workday collection failed; retry will replay discovery");
      }
    });
}

/** Run the command with `argv` in `process.argv` form. `.env` fills options that are not set. */
export async function main(argv: readonly string[], program: Command = createProgram()): Promise<void> {
  prepareEnvironment(program);
  await program.parseAsync(argv);
}
