/** Keep deployable services independent as the workspace grows. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Every workspace package in `apps/` and `packages/`, with its directory and kind. */
const PROJECTS = ["apps", "packages"].flatMap((kind) =>
  readdirSync(join(ROOT, kind)).map((name) => {
    const directory = join(ROOT, kind, name);
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as Manifest;
    return { kind, directory, manifest };
  }),
);
const APP_NAMES = new Set(PROJECTS.filter(({ kind }) => kind === "apps").map(({ manifest }) => manifest.name));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return path.endsWith(".ts") ? [path] : [];
  });
}

/** The package name of each bare import: `@scope/name/sub` → `@scope/name`, `name/sub` → `name`. */
function importedPackages(source: string): string[] {
  const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"'./][^"']*)["']/g)].map(
    (m) => m[1] as string,
  );
  return specifiers
    .filter((specifier) => !specifier.startsWith("node:") && !builtinModules.includes(specifier))
    .map((specifier) =>
      specifier
        .split("/")
        .slice(0, specifier.startsWith("@") ? 2 : 1)
        .join("/"),
    );
}

test.each(PROJECTS.map((project) => [project.manifest.name, project] as const))(
  "%s imports only its declared dependencies",
  (_, { directory, manifest }) => {
    const declared = new Set(Object.keys(manifest.dependencies ?? {}));
    for (const file of sourceFiles(join(directory, "src"))) {
      for (const imported of importedPackages(readFileSync(file, "utf8"))) {
        if (imported === manifest.name) {
          continue;
        }
        expect(APP_NAMES.has(imported), `${file} imports deployable service ${imported}; use a library or events`).toBe(
          false,
        );
        expect(declared.has(imported), `${file} imports undeclared dependency ${imported}`).toBe(true);
      }
    }
  },
);

test("services do not depend on other services", () => {
  for (const { manifest } of PROJECTS) {
    const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    expect(
      dependencies.filter((name) => APP_NAMES.has(name)),
      manifest.name,
    ).toEqual([]);
  }
});
