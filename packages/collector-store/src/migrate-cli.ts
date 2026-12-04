#!/usr/bin/env bun
/** `collector-store-migrate`: apply the collector schema's migrations to DATABASE_URL. */
import { configureLogging, logger, numberOption, requireBun } from "@bovie/cli-common";
import { loadDatabaseConfig } from "@bovie/postgres-common";
import { Command } from "commander";
import { upgrade } from "./migrations.ts";

requireBun("collector-store-migrate");

const program = new Command("collector-store-migrate")
  .description("Apply this schema's migrations to DATABASE_URL.")
  .option(
    "--wait-timeout <seconds>",
    "Seconds to wait for database readiness before migrating.",
    numberOption({ min: 0 }),
    0,
  )
  .action(async ({ waitTimeout }: { waitTimeout: number }) => {
    configureLogging();
    await upgrade(loadDatabaseConfig(), { waitTimeout });
  });

try {
  await program.parseAsync();
} catch (error) {
  logger.error({ err: error }, "Migration failed");
  process.exitCode = 1;
}
