/**
 * Environment loading and logging for app entrypoints.
 *
 * Every process logs through the one `logger` below. An entrypoint calls `loadDotEnv()`
 * before it reads options from the environment, then `configureLogging()`.
 */
import { existsSync } from "node:fs";
import { type Command, InvalidArgumentError } from "commander";
import { pino } from "pino";

/**
 * JSON lines with a level name, which Railway reads as the log severity. Errors go to stderr
 * and everything else to stdout: Railway also shows every stderr line as an error.
 */
export const logger = pino(
  {
    level: "info",
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  },
  pino.multistream(
    [
      { level: "trace", stream: process.stdout },
      { level: "error", stream: process.stderr },
    ],
    { dedupe: true },
  ),
);

/** Load `path` into `process.env` when the file exists. Variables already set keep their value. */
export function loadDotEnv(path = ".env"): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}

/** Load `.env` and show debug messages only when `debug` is set. */
export function configureLogging({ debug = false }: { debug?: boolean } = {}): void {
  loadDotEnv();
  logger.level = debug ? "debug" : "info";
}

/** The "at ..." lines of the error's stack, without its message, which can contain secrets. */
function stackFrames(error: unknown): string {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  return stack
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}

/** Log that `operation` failed, with the error's class and stack frames but not its message. */
export function logFailure(error: unknown, operation: string): void {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  logger.error(`${operation} failed (${name}).\n${stackFrames(error)}`);
}

/**
 * A Commander option parser for a number of at least `min`. With `integer`, it also rejects
 * fractions.
 */
export function numberOption({ min, integer = false }: { min: number; integer?: boolean }) {
  return (value: string): number => {
    const number = Number(value);
    if (value.trim() === "" || Number.isNaN(number) || (integer && !Number.isInteger(number))) {
      throw new InvalidArgumentError(`Must be ${integer ? "an integer" : "a number"}.`);
    }
    if (number < min) {
      throw new InvalidArgumentError(`Must be at least ${min}.`);
    }
    return number;
  };
}

const TRUE_VALUES = new Set(["1", "true", "t", "yes", "y", "on"]);
const FALSE_VALUES = new Set(["0", "false", "f", "no", "n", "off"]);

/**
 * Load `.env`, then apply these rules to the options of `command` that read a variable with
 * `.env()`. Call it once before `command.parseAsync()`.
 *
 * - An empty variable counts as unset, so the option keeps its default.
 * - A flag reads its variable as a boolean: "false", "0", "no" or "off" leave it off.
 *
 * Commander reads `process.env` itself, so the rules delete the variables that count as unset.
 * Splitting a list from one variable depends on the option and stays with each app.
 */
export function prepareEnvironment(command: Command, dotEnvPath = ".env"): void {
  loadDotEnv(dotEnvPath);
  for (const option of command.options) {
    const name = option.envVar;
    const value = name === undefined ? undefined : process.env[name];
    if (name === undefined || value === undefined) {
      continue;
    }
    if (value === "") {
      delete process.env[name];
    } else if (option.isBoolean()) {
      const flag = value.trim().toLowerCase();
      if (FALSE_VALUES.has(flag)) {
        delete process.env[name];
      } else if (!TRUE_VALUES.has(flag)) {
        command.error(`Error: Invalid value for '${option.long}': '${value}' is not a valid boolean.`, { exitCode: 2 });
      }
    }
  }
}

/**
 * Stop with an error unless the process runs on Bun. Each collector command calls it first:
 * the collectors are short-lived workers that run on Bun, and Workday rejects Node's HTTP
 * client with 429 responses.
 */
export function requireBun(command: string): void {
  if (process.versions.bun === undefined) {
    logger.error("%s runs only on Bun. Start it with bun, not node.", command);
    process.exit(1);
  }
}
