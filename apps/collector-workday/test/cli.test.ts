/** The command line, with PostgreSQL, NATS and the collection replaced by stubs. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { Publisher } from "@bovie/nats-client";
import { openDatabase } from "@bovie/postgres-common";
import { CommanderError } from "commander";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createProgram, main } from "../src/cli.ts";
import { collect } from "../src/workday.ts";

vi.mock("node:timers/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:timers/promises")>()),
  setTimeout: vi.fn(async () => {}),
}));
vi.mock("@bovie/postgres-common", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bovie/postgres-common")>()),
  openDatabase: vi.fn(() => ({ $client: { end: async () => {} } })),
}));
vi.mock("@bovie/collector-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bovie/collector-store")>()),
  startRecording: vi.fn(async (_pool: unknown, fetch: typeof globalThis.fetch) => fetch),
}));
vi.mock("@bovie/nats-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bovie/nats-client")>()),
  Publisher: {
    open: vi.fn(async () => ({
      publish: async () => {
        throw new Error("CLI tests replace collection");
      },
      [Symbol.asyncDispose]: async () => {},
    })),
  },
}));
vi.mock("../src/workday.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/workday.ts")>()),
  collect: vi.fn(async () => {}),
}));

const BOARD = '{"url": "https://example.wd1.myworkdayjobs.com/Careers", "company": "Example"';
const startDirectory = process.cwd();

beforeEach(() => {
  process.chdir(mkdtempSync(join(tmpdir(), "collector-workday-")));
  vi.stubEnv("WORKDAY_BOARDS", undefined);
  vi.stubEnv("WORKDAY_LIMIT", undefined);
  vi.stubEnv("WORKDAY_START_JITTER", undefined);
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
});

afterEach(() => {
  process.chdir(startDirectory);
  vi.unstubAllEnvs();
  // Back to the stub implementations above: some tests replace them.
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

/** Run the CLI in process: return its exit status and everything Commander wrote. */
async function invoke(args: string[] = []) {
  const chunks: string[] = [];
  const write = (text: string) => void chunks.push(text);
  const program = createProgram().exitOverride().configureOutput({ writeOut: write, writeErr: write });
  try {
    await main(["node", "collector-workday", ...args], program);
    return { exitCode: 0, output: chunks.join("") };
  } catch (error) {
    if (error instanceof CommanderError) {
      return { exitCode: error.exitCode, output: chunks.join("") };
    }
    throw error;
  }
}

test("workday CLI reads boards from the environment", async () => {
  writeFileSync(".env", `WORKDAY_LIMIT=5\nWORKDAY_BOARDS='[${BOARD}, "searchText": "data"}]'\n`);
  let result = await invoke();
  expect(result.exitCode, result.output).toBe(0);
  const calls = vi.mocked(collect).mock.calls;
  const [boards, options] = [calls.at(-1)?.[3], calls.at(-1)?.[4]];
  expect(boards?.map((board) => [board.name, board.searchText])).toEqual([["example/Careers", "data"]]);
  expect(options).toEqual({ limit: 5 });
  result = await invoke(["--boards", `[${BOARD}}]`]);
  expect(result.exitCode, result.output).toBe(0);
  expect(calls.at(-1)?.[3][0]?.searchText).toBe("");
  result = await invoke(["--boards", '[{"url": "x"}]']);
  expect(result.exitCode).toBe(2);
  expect(result.output).toContain("WORKDAY_BOARDS");
});

test.each([undefined, "", "[]"])("workday CLI without boards fails before connecting (%j)", async (value) => {
  if (value !== undefined) {
    vi.stubEnv("WORKDAY_BOARDS", value);
  }
  vi.mocked(openDatabase).mockImplementation(() => {
    throw new Error("connected without boards");
  });
  vi.mocked(Publisher.open).mockImplementation(() => {
    throw new Error("connected without boards");
  });
  const result = await invoke();
  expect(result.exitCode).toBe(2);
  expect(result.output).toContain("WORKDAY_BOARDS");
  expect(openDatabase).not.toHaveBeenCalled();
  expect(Publisher.open).not.toHaveBeenCalled();
});

test("workday CLI waits a random start delay before collecting", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  const events: string[] = [];
  vi.mocked(setTimeout).mockImplementation(async (ms) => void events.push(`wait ${ms}`));
  vi.mocked(collect).mockImplementation(async () => void events.push("collect"));
  let result = await invoke(["--boards", `[${BOARD}}]`]);
  expect(result.exitCode, result.output).toBe(0);
  // Half of the default 300 s window.
  expect(events).toEqual(["wait 150000", "collect"]);
  events.length = 0;
  vi.stubEnv("WORKDAY_START_JITTER", "0");
  result = await invoke(["--boards", `[${BOARD}}]`]);
  expect(result.exitCode, result.output).toBe(0);
  expect(events).toEqual(["wait 0", "collect"]);
});
