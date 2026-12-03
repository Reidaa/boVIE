import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("@bovie/postgres-common");
  vi.doUnmock("@bovie/nats-client");
  vi.resetModules();
  vi.unstubAllEnvs();
});

test("imports do not open the database", async () => {
  vi.resetModules();
  const opened: string[] = [];
  vi.doMock("@bovie/postgres-common", async (original) => ({
    ...(await original<typeof import("@bovie/postgres-common")>()),
    openDatabase: () => void opened.push("openDatabase"),
    loadDatabaseConfig: () => void opened.push("loadDatabaseConfig"),
  }));
  vi.doMock("@bovie/nats-client", async (original) => {
    const module = await original<typeof import("@bovie/nats-client")>();
    return {
      ...module,
      connect: () => void opened.push("connect"),
      Publisher: { open: () => void opened.push("Publisher.open") },
    };
  });
  vi.stubEnv("DATABASE_URL", undefined);
  await import("../src/cli.ts");
  await import("../src/collection.ts");
  await import("../src/api.ts");
  expect(opened).toEqual([]);
});
