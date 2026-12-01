/**
 * Check an app's bundles the way its Docker image runs them. Each app runs it as its
 * `verify:packages` task, after `build`, from the app's directory:
 *
 *     node ../../scripts/check-bundles.ts
 *
 * Each command in `dist/` runs alone from an empty directory, through its shebang, without the
 * workspace's node_modules or the services' secrets. Bun's metafile lists the modules in each
 * bundle; a bundle must not contain another app or a module that its service must not use.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const APPS = ["collector-business-france", "collector-workday", "discord-intake", "discord-sender"];

/** Modules that each service must not contain, besides the other apps. */
const FORBIDDEN: Record<string, string[]> = {
  "collector-business-france": ["packages/discord-store/"],
  "collector-workday": ["packages/discord-store/"],
  "discord-intake": ["packages/collector-store/"],
  "discord-sender": ["packages/collector-store/", "@nats-io"],
};

/** Extra arguments to check besides `--help`, per command. */
const EXTRA_CHECKS: Record<string, string[][]> = {
  "collector-business-france": [["--version"]],
};

const app = basename(process.cwd());
const forbidden = FORBIDDEN[app];
if (forbidden === undefined) {
  throw new Error(`Run this script from one of the app directories: ${APPS.join(", ")}`);
}
const blocked = [...forbidden, ...APPS.filter((other) => other !== app).map((other) => `apps/${other}/`)];

const commands = readdirSync("dist")
  .filter((file) => file.endsWith(".mjs"))
  .map((file) => file.replace(/\.mjs$/, ""));
if (!commands.includes(app) || commands.length !== 2) {
  throw new Error(`Expected dist/ to hold ${app} and its migration command, found ${commands.join(", ")}`);
}

const environment = { ...process.env };
for (const key of ["DATABASE_URL", "DISCORD_WEBHOOK_URL", "NODE_PATH", "NATS_URL", "NATS_USER", "NATS_PASSWORD"]) {
  delete environment[key];
}

const directory = mkdtempSync(join(tmpdir(), `bovie-${app}-`));
try {
  for (const command of commands) {
    const meta = JSON.parse(readFileSync(join("dist", "meta", `${command}.json`), "utf8")) as {
      inputs: Record<string, unknown>;
    };
    for (const input of Object.keys(meta.inputs)) {
      const match = blocked.find((pattern) => input.includes(pattern));
      if (match) {
        throw new Error(`${command} bundles ${input}, which ${app} must not use (${match})`);
      }
    }
    const bundle = join(directory, `${command}.mjs`);
    copyFileSync(join("dist", `${command}.mjs`), bundle);
    for (const args of [["--help"], ...(command === app ? (EXTRA_CHECKS[app] ?? []) : [])]) {
      const result = spawnSync(bundle, args, { cwd: directory, env: environment, encoding: "utf8" });
      if (result.status !== 0) {
        throw new Error(
          `${command} ${args.join(" ")} exited with ${result.status}:\n${result.stderr}${result.error ?? ""}`,
        );
      }
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log(JSON.stringify({ service: app, isolated_bundle: "passed", commands }));
