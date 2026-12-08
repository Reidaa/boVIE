import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Database } from "@bovie/postgres-common";
import { afterEach, expect, test, vi } from "vitest";
import { type CliDependencies, createProgram, main } from "../src/cli.ts";
import type { SearchParameters } from "../src/search.ts";

const startDirectory = process.cwd();

afterEach(() => {
  process.chdir(startDirectory);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** CLI dependencies that open nothing and hand each search to `collect`. */
function dependencies(collect: CliDependencies["collect"]): CliDependencies {
  return {
    openDatabase: () => ({ $client: { end: async () => {} } }) as unknown as Database,
    openPublisher: async () => ({
      publish: async () => {
        throw new Error("CLI tests replace collection");
      },
      [Symbol.asyncDispose]: async () => {},
    }),
    collect,
  };
}

function run(collect: CliDependencies["collect"], args: string[] = []): Promise<void> {
  return main(["node", "collector-business-france", ...args], createProgram(dependencies(collect)).exitOverride());
}

test("the CLI loads .env before resolving options", async () => {
  const directory = mkdtempSync(join(tmpdir(), "bovie-"));
  writeFileSync(join(directory, ".env"), "BUSINESS_FRANCE_LIMIT=7\nDATABASE_URL=postgres://u:p@localhost/source\n");
  process.chdir(directory);
  vi.stubEnv("BUSINESS_FRANCE_LIMIT", undefined);
  vi.stubEnv("DATABASE_URL", undefined);
  const observed: number[] = [];
  await run(async (params) => {
    observed.push(params.limit);
  });
  expect(observed).toEqual([7]);
});

test("the example environment is accepted", async () => {
  const example = readFileSync(join(import.meta.dirname, "../../../.env.example"), "utf8");
  for (const [name, value] of Object.entries(parseEnv(example))) {
    vi.stubEnv(name, value);
  }
  const observed: SearchParameters[] = [];
  await run(async (params) => {
    observed.push(params);
  });
  expect(observed[0]?.limit).toBe(25);
  expect(observed[0]?.countriesIds.length).toBeGreaterThan(0);
});

test("--country selects the country's ID", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
  vi.stubEnv("BUSINESS_FRANCE_COUNTRY", undefined);
  vi.stubEnv("BUSINESS_FRANCE_REGION", undefined);
  const observed: string[][] = [];
  for (const country of ["canada", "CANADA"]) {
    await run(
      async (params) => {
        observed.push(params.countriesIds);
      },
      ["--country", country],
    );
  }
  expect(observed).toEqual([["CA"], ["CA"]]);
});

test("BUSINESS_FRANCE_COUNTRY selects the country's ID", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
  vi.stubEnv("BUSINESS_FRANCE_COUNTRY", "canada");
  vi.stubEnv("BUSINESS_FRANCE_REGION", undefined);
  const observed: string[][] = [];
  await run(async (params) => {
    observed.push(params.countriesIds);
  });
  expect(observed).toEqual([["CA"]]);
});

/** The search that the CLI sends with `args` and no filter in the environment. */
async function searchFor(args: string[]): Promise<SearchParameters> {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
  for (const name of ["BUSINESS_FRANCE_REGION", "BUSINESS_FRANCE_COUNTRY", "BUSINESS_FRANCE_SPECIALIZATION"]) {
    vi.stubEnv(name, undefined);
  }
  const observed: SearchParameters[] = [];
  await run(async (params) => {
    observed.push(params);
  }, args);
  return observed[0]!;
}

test("--geozone selects every country of the zone, in any case", async () => {
  for (const zone of ["amerique du nord", "AMERIQUE DU NORD"]) {
    expect((await searchFor(["--geozone", zone])).countriesIds).toEqual(["BS", "CA", "US"]);
  }
});

test("--specialization selects the specialization's ID", async () => {
  expect((await searchFor(["-s", "Information Systems"])).specializationsIds).toEqual(["24"]);
});

test("filter IDs are unique and sorted", async () => {
  // The collector hashes the search into its checkpoint key, so the same filters need the same IDs.
  const params = await searchFor([
    "-c",
    "france",
    "-c",
    "canada",
    "-g",
    "amerique du nord",
    "-s",
    "information systems",
    "-s",
    "business",
    "-s",
    "BUSINESS",
  ]);
  expect(params.countriesIds).toEqual(["BS", "CA", "FR", "US"]);
  expect(params.specializationsIds).toEqual(["193", "24"]);
});

test("an unknown filter value stops with exit code 2", async () => {
  for (const args of [
    ["-g", "nowhere"],
    ["-c", "atlantis"],
    ["-s", "nope"],
  ]) {
    await expect(searchFor(args)).rejects.toMatchObject({ exitCode: 2, code: "commander.invalidArgument" });
  }
});

test("a Business France failure is logged on stderr", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/source");
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => stdout.push(String(chunk)) > 0);
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => stderr.push(String(chunk)) > 0);
  await expect(
    run(async () => {
      throw new Error("source down");
    }),
  ).rejects.toMatchObject({ exitCode: 1 });
  // Railway marks stderr lines as errors, so only the failure belongs there.
  expect(stdout.join("")).toContain('"level":"info"');
  expect(stdout.join("")).toContain("Starting");
  expect(stderr.join("")).toContain('"level":"error"');
  expect(stderr.join("")).toContain("source down");
  expect(stdout.join("")).not.toContain('"level":"error"');
});
