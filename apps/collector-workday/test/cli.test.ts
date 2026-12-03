/** The command line, with PostgreSQL, NATS and the collection replaced by stubs. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Publisher } from "@bovie/nats-client";
import { openDatabase } from "@bovie/postgres-common";
import { CommanderError } from "commander";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createProgram, main } from "../src/cli.ts";
import { collect } from "../src/workday.ts";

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
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
});

afterEach(() => {
  process.chdir(startDirectory);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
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
