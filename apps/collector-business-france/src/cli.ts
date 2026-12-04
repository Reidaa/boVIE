/**
 * The `collector-business-france` command. `main.ts` calls `main(process.argv)`; tests build
 * the program with `createProgram(stubs)` so that nothing connects.
 */
import { configureLogging, logger, numberOption, prepareEnvironment } from "@bovie/cli-common";
import { startRecording } from "@bovie/collector-store";
import { Publisher } from "@bovie/nats-client";
import type { OfferEvent } from "@bovie/offer-events";
import { type Database, type DatabaseConfig, loadDatabaseConfig, openDatabase } from "@bovie/postgres-common";
import { Command, Option } from "commander";
import packageJson from "../package.json" with { type: "json" };
import { BusinessFranceApi } from "./api.ts";
import { collect } from "./collection.ts";
import { configFromParams } from "./config.ts";
import { getCountryNames } from "./country.ts";
import { getZoneNames } from "./geozone.ts";
import { type SearchParameters, searchParameters } from "./search.ts";
import { getSpecializationNames } from "./specialization.ts";

export const DEFAULT_OFFER_LIMIT = 25;

/** What a run opens and does. Tests replace them. */
export interface CliDependencies {
  openDatabase: (config: DatabaseConfig) => Database;
  openPublisher: () => Promise<{ publish: (event: OfferEvent) => Promise<void> } & AsyncDisposable>;
  collect: (params: SearchParameters, db: Database, publish: (event: OfferEvent) => Promise<void>) => Promise<void>;
}

const defaultDependencies: CliDependencies = {
  openDatabase,
  openPublisher: () => Publisher.open(),
  collect: async (params, db, publish) => {
    const api = new BusinessFranceApi({
      fetch: await startRecording(db, fetch),
      apiKey: process.env.BUSINESS_FRANCE_API_KEY,
    });
    return collect(params, db, {
      search: (page) => api.searchIds(page),
      fetchJob: (offerId) => api.getFromId(offerId),
      publish,
    });
  },
};

/** Collect each repetition of an option. */
function repeated(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

/** A repeatable option that takes one of `choices`, case-insensitively. */
function choiceOption(flags: string, envVar: string, description: string, choices: string[]): Option {
  return new Option(flags, `${description} (choices: ${choices.map((choice) => `"${choice}"`).join(", ")})`)
    .env(envVar)
    .argParser(repeated);
}

/**
 * The values of a choice option, each replaced by its choice. An environment value holds a
 * comma-separated list, and an empty one counts as unset.
 */
function choiceValues(command: Command, key: string, hint: string, choices: string[]): string[] {
  const values = (command.getOptionValue(key) as string[] | undefined) ?? [];
  const items =
    command.getOptionValueSource(key) === "env" ? values.flatMap((value) => (value ? value.split(",") : [])) : values;
  return items.map((item) => {
    const choice = choices.find((candidate) => candidate.toLowerCase() === item.toLowerCase());
    if (choice === undefined) {
      const list = choices.map((candidate) => `'${candidate.toLowerCase()}'`).join(", ");
      command.error(`Error: Invalid value for ${hint}: '${item}' is not one of ${list}.`, {
        exitCode: 2,
        code: "commander.invalidArgument",
      });
    }
    return choice;
  });
}

/** The Commander program. Parse it with `main`, which loads `.env` first. */
export function createProgram(dependencies: CliDependencies = defaultDependencies): Command {
  return new Command("collector-business-france")
    .description("Bovie - A tool to discover VIE/VIA opportunities from Business France")
    .helpOption("--help", "Show this message and exit.")
    .version(`Bovie ${packageJson.version}`, "--version", "Show the version and exit.")
    .addOption(new Option("--debug", "Enable debug logging").env("BUSINESS_FRANCE_DEBUG"))
    .addOption(
      new Option("--limit <integer>", "Search results inspected per run, at least 1")
        .env("BUSINESS_FRANCE_LIMIT")
        .argParser(numberOption({ min: 1, integer: true }))
        .default(DEFAULT_OFFER_LIMIT),
    )
    .addOption(
      choiceOption("-g, --geozone <geozone>", "BUSINESS_FRANCE_REGION", "Regions to filter on", getZoneNames()),
    )
    .addOption(
      choiceOption(
        "-c, --country <country>",
        "BUSINESS_FRANCE_COUNTRY",
        "Countries to filter on",
        getCountryNames().map((name) => name.toLowerCase()),
      ),
    )
    .addOption(
      choiceOption(
        "-s, --specialization <specialization>",
        "BUSINESS_FRANCE_SPECIALIZATION",
        "Specializations to filter on",
        getSpecializationNames(),
      ),
    )
    .action(async (options: { debug?: boolean; limit: number }, command: Command) => {
      const geozone = choiceValues(command, "geozone", "'--geozone' / '-g'", getZoneNames());
      const country = choiceValues(command, "country", "'--country' / '-c'", getCountryNames());
      const specialization = choiceValues(
        command,
        "specialization",
        "'--specialization' / '-s'",
        getSpecializationNames(),
      );
      configureLogging({ debug: options.debug === true });

      const config = configFromParams({
        limit: options.limit,
        regions: geozone,
        specializations: specialization,
        countries: country,
      });
      const params = searchParameters({
        limit: config.search.limit,
        specializationsIds: config.search.specializations,
        countriesIds: config.search.countries,
      });

      logger.debug("limit: %s", options.limit);
      logger.debug("geozones: %j", geozone);
      logger.debug("specializations: %j", specialization);
      logger.debug("countries: %j", country);
      logger.debug("Config: %j", config);

      logger.info("Starting ...");
      const db = dependencies.openDatabase(loadDatabaseConfig());
      try {
        try {
          await using publisher = await dependencies.openPublisher();
          await dependencies.collect(params, db, (event) => publisher.publish(event));
        } finally {
          await db.$client.end();
        }
      } catch (error) {
        logger.error({ err: error }, "Business France collection failed");
        command.error("Error: Business France collection failed");
      }
      logger.info("Done ...");
    });
}

/** Load `.env`, then run `program` with `argv` (`process.argv` form). */
export async function main(argv: string[], program: Command = createProgram()): Promise<void> {
  prepareEnvironment(program);
  await program.parseAsync(argv);
}
