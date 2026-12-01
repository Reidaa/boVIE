import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, Option } from "commander";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  configureLogging,
  loadDotEnv,
  logFailure,
  logger,
  numberOption,
  prepareEnvironment,
  requireBun,
} from "../src/index.ts";

/** Capture what the logger writes to stdout and stderr. */
function captureOutput() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => out.push(String(chunk)) > 0);
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => err.push(String(chunk)) > 0);
  return { out: () => out.join(""), err: () => err.join("") };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("errors go to stderr and the rest to stdout", () => {
  // Railway shows every stderr line as an error, so normal logs use stdout.
  const output = captureOutput();
  configureLogging({ debug: true });
  logger.debug("debug message");
  logger.info("info message");
  logger.error("error message");
  expect(output.out()).toContain("debug message");
  expect(output.out()).toContain("info message");
  expect(output.out()).not.toContain("error message");
  expect(output.err()).toContain("error message");
  expect(output.err()).not.toContain("info message");
});

test("debug messages are hidden by default", () => {
  const output = captureOutput();
  configureLogging();
  logger.debug("debug message");
  expect(output.out()).not.toContain("debug message");
});

test("log lines carry a level name that Railway reads", () => {
  const output = captureOutput();
  configureLogging();
  logger.warn("careful");
  expect(JSON.parse(output.out())).toMatchObject({ level: "warn", msg: "careful" });
});

test("a failure log keeps the stack frames but not the message", () => {
  const output = captureOutput();
  configureLogging();
  logFailure(new TypeError("token=secret"), "Delivery");
  const line = JSON.parse(output.err());
  expect(line.msg).toMatch(/^Delivery failed \(TypeError\)\.\n\s+at /);
  expect(output.err()).not.toContain("secret");
});

test(".env fills only variables that are not set", () => {
  const directory = mkdtempSync(join(tmpdir(), "bovie-env-"));
  writeFileSync(join(directory, ".env"), "BOVIE_TEST_A=from-file\nBOVIE_TEST_B=from-file\n");
  vi.stubEnv("BOVIE_TEST_A", "from-environment");
  vi.stubEnv("BOVIE_TEST_B", undefined);
  loadDotEnv(join(directory, ".env"));
  expect(process.env.BOVIE_TEST_A).toBe("from-environment");
  expect(process.env.BOVIE_TEST_B).toBe("from-file");
});

test("a missing .env is ignored", () => {
  expect(() => loadDotEnv(join(tmpdir(), "bovie-missing", ".env"))).not.toThrow();
});

test("number options enforce their range", () => {
  const limit = numberOption({ min: 1, integer: true });
  expect(limit("25")).toBe(25);
  expect(() => limit("0")).toThrow(/at least 1/);
  expect(() => limit("2.5")).toThrow(/integer/);
  expect(() => limit("many")).toThrow(/integer/);
  expect(numberOption({ min: 0 })("0.5")).toBe(0.5);
});

test("a stop signal aborts the pause and is logged once", async () => {
  const { pause, stopOnSignals } = await import("../src/shutdown.ts");
  const output = captureOutput();
  configureLogging();
  using stop = stopOnSignals("message");
  const waiting = pause(60, stop.signal);
  process.emit("SIGTERM", "SIGTERM");
  expect(await waiting).toBe(false);
  expect(stop.signal.aborted).toBe(true);
  expect(output.out()).toContain("Received SIGTERM; stopping after the current message");
  expect(await pause(0)).toBe(true);
});

describe("environment rules", () => {
  function program() {
    return new Command("probe")
      .exitOverride()
      .configureOutput({ writeErr: () => {} })
      .addOption(
        new Option("--limit <n>")
          .env("PROBE_LIMIT")
          .argParser(numberOption({ min: 1 }))
          .default(25),
      )
      .addOption(new Option("--debug").env("PROBE_DEBUG"))
      .action(() => {});
  }

  test("an empty variable counts as unset", async () => {
    vi.stubEnv("PROBE_LIMIT", "");
    const command = program();
    prepareEnvironment(command);
    await command.parseAsync([], { from: "user" });
    expect(command.opts().limit).toBe(25);
  });

  test.each([
    ["false", undefined],
    ["0", undefined],
    ["Off", undefined],
    ["true", true],
    ["1", true],
  ])("a flag variable %s reads as a boolean", async (value, expected) => {
    vi.stubEnv("PROBE_DEBUG", value);
    const command = program();
    prepareEnvironment(command);
    await command.parseAsync([], { from: "user" });
    expect(command.opts().debug).toBe(expected);
  });

  test("an invalid flag variable is a usage error", () => {
    vi.stubEnv("PROBE_DEBUG", "maybe");
    expect(() => prepareEnvironment(program())).toThrow(/'maybe' is not a valid boolean/);
  });

  test(".env is loaded before the rules apply", () => {
    const directory = mkdtempSync(join(tmpdir(), "bovie-env-"));
    writeFileSync(join(directory, ".env"), "PROBE_LIMIT=\n");
    vi.stubEnv("PROBE_LIMIT", undefined);
    const command = program();
    prepareEnvironment(command, join(directory, ".env"));
    expect(process.env.PROBE_LIMIT).toBeUndefined();
  });
});

test("a Bun-only command stops on another runtime", () => {
  // The suite runs on Node, so the guard must refuse.
  const output = captureOutput();
  configureLogging();
  const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
  expect(() => requireBun("collector-workday")).toThrow("exit 1");
  expect(exit).toHaveBeenCalledWith(1);
  expect(JSON.parse(output.err()).msg).toBe("collector-workday runs only on Bun. Start it with bun, not node.");
});
