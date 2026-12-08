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
import { COUNTRY_IDS, countriesInZones } from "./country.ts";
import { ZONE_IDS } from "./geozone.ts";
import { type SearchParameters, searchParameters } from "./search.ts";
import { SPECIALIZATION_IDS } from "./specialization.ts";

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

/** A repeatable option that takes one of the lower-case names in `ids`, in any case. */
function choiceOption(flags: string, envVar: string, description: string, ids: ReadonlyMap<string, string>): Option {
  const choices = [...ids.keys()].map((name) => `"${name}"`).join(", ");
  return new Option(flags, `${description} (choices: ${choices})`).env(envVar).argParser(repeated);
}

/**
 * The IDs of the names given to a choice option. An environment value holds a comma-separated
 * list, and an empty one counts as unset. An unknown name stops the command with exit code 2.
 */
function choiceIds(command: Command, key: string, hint: string, ids: ReadonlyMap<string, string>): string[] {
  const values = (command.getOptionValue(key) as string[] | undefined) ?? [];
  const names =
    command.getOptionValueSource(key) === "env" ? values.flatMap((value) => (value ? value.split(",") : [])) : values;
  return names.map((name) => {
    const id = ids.get(name.toLowerCase());
    if (id === undefined) {
      const list = [...ids.keys()].map((choice) => `'${choice}'`).join(", ");
      command.error(`Error: Invalid value for ${hint}: '${name}' is not one of ${list}.`, {
        exitCode: 2,
        code: "commander.invalidArgument",
      });
    }
    return id;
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
    .addOption(choiceOption("-g, --geozone <geozone>", "BUSINESS_FRANCE_REGION", "Regions to filter on", ZONE_IDS))
    .addOption(
      choiceOption("-c, --country <country>", "BUSINESS_FRANCE_COUNTRY", "Countries to filter on", COUNTRY_IDS),
    )
    .addOption(
      choiceOption(
        "-s, --specialization <specialization>",
        "BUSINESS_FRANCE_SPECIALIZATION",
        "Specializations to filter on",
        SPECIALIZATION_IDS,
      ),
    )
    .action(async (options: { debug?: boolean; limit: number }, command: Command) => {
      const zoneIds = choiceIds(command, "geozone", "'--geozone' / '-g'", ZONE_IDS);
      const countryIds = choiceIds(command, "country", "'--country' / '-c'", COUNTRY_IDS);
      const specializationIds = choiceIds(command, "specialization", "'--specialization' / '-s'", SPECIALIZATION_IDS);
      configureLogging({ debug: options.debug === true });

      // A zone adds all of its countries. The IDs are unique and sorted, so the same filters
      // always give the same search and so the same checkpoint key.
      const params = searchParameters({
        limit: options.limit,
        countriesIds: [...new Set([...countryIds, ...countriesInZones(zoneIds)])].sort(),
        specializationsIds: [...new Set(specializationIds)].sort(),
      });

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
