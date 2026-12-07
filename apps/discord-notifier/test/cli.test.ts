import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.ts";

const startDirectory = process.cwd();

afterEach(() => {
  process.chdir(startDirectory);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("the notifier without a webhook turns delivery off", async () => {
  // Railway does not copy the sealed webhook into PR environments.
  process.chdir(mkdtempSync(join(tmpdir(), "bovie-notifier-")));
  vi.stubEnv("DISCORD_WEBHOOK_URL", undefined);
  // An invalid database URL makes the test fail if the notifier opens a db.
  vi.stubEnv("DATABASE_URL", "no delivery");
  const out: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => out.push(String(chunk)) > 0);

  await main(["node", "discord-notifier"]);

  expect(process.exitCode ?? 0).toBe(0);
  expect(out.join("")).toContain("Discord delivery is off");
});
