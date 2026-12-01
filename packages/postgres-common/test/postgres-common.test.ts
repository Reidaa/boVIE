import { inspect } from "node:util";
import { expect, test, vi } from "vitest";
import { InvalidDatabaseUrl, parseDatabaseUrl } from "../src/index.ts";
import { type Clock, waitForDatabase } from "../src/migrate.ts";

test("PostgreSQL configuration", () => {
  const settings = parseDatabaseUrl("postgres://worker:secret@localhost/source");
  expect(settings).toMatchObject({ host: "localhost", port: 5432, user: "worker", database: "source" });
  expect(inspect(settings)).not.toContain("secret");
  expect(JSON.stringify({ ...settings })).not.toContain("secret");
  const railway = parseDatabaseUrl("postgresql://worker:p%40ss@localhost:5433/source");
  expect(railway.password).toBe("p@ss");
  expect(railway.port).toBe(5433);
  for (const url of [
    "mysql://u:p@host/db",
    "sqlite://",
    "postgres://u:p@host",
    "not a url",
    "postgres://u:p@host:port/db",
  ]) {
    expect(() => parseDatabaseUrl(url)).toThrow(InvalidDatabaseUrl);
  }
});

test("an invalid URL error never shows the URL", () => {
  expect(() => parseDatabaseUrl("mysql://u:hunter2@host/db")).toThrow(
    expect.objectContaining({ message: expect.not.stringContaining("hunter2") }),
  );
});

/** A clock that returns `times` in order and records each pause. */
function fakeClock(times: number[]): Clock & { pauses: number[] } {
  const pauses: number[] = [];
  let index = 0;
  return {
    pauses,
    now: () => times[Math.min(index++, times.length - 1)] as number,
    sleep: async (s) => void pauses.push(s),
  };
}

test("database readiness retries connection failures", async () => {
  const connection = {};
  const connect = vi.fn().mockRejectedValueOnce(new Error("ECONNREFUSED")).mockResolvedValueOnce(connection);
  const clock = fakeClock([0]);
  await expect(waitForDatabase(connect, 10, clock)).resolves.toBe(connection);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(clock.pauses).toEqual([2]);
});

test("database readiness deadline is bounded", async () => {
  const connect = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
  const clock = fakeClock([0, 2, 3]);
  await expect(waitForDatabase(connect, 3, clock)).rejects.toThrow("ECONNREFUSED");
  expect(connect).toHaveBeenCalledTimes(2);
  expect(clock.pauses).toEqual([1]);
});

test("a missing database is not retried", async () => {
  const connect = vi.fn().mockRejectedValue(Object.assign(new Error("database does not exist"), { code: "3D000" }));
  const clock = fakeClock([0]);
  await expect(waitForDatabase(connect, 10, clock)).rejects.toThrow("database does not exist");
  expect(connect).toHaveBeenCalledTimes(1);
  expect(clock.pauses).toEqual([]);
});
