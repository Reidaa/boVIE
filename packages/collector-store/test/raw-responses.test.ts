import { describeWithPostgres, testDatabases } from "@bovie/test-support";
import { asc, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { RAW_RESPONSE_RETENTION_MS, rawResponses, startRecording } from "../src/index.ts";
import { upgrade } from "../src/migrations.ts";

const createDatabase = testDatabases();

describeWithPostgres("raw responses", () => {
  test("each response is stored with its request, before the collector reads it", async () => {
    const { db } = await createDatabase(upgrade);
    const responses = [
      new Response('{"jobPostings":[{}]}', { status: 200 }),
      new Response("Too Many Requests", { status: 429 }),
    ];
    const fetch = await startRecording(db, async () => responses.shift()!);

    const search = await fetch("https://example.com/jobs", { method: "POST", body: '{"offset":0}' });
    const detail = await fetch("https://example.com/job/1");

    expect(await search.json()).toEqual({ jobPostings: [{}] });
    expect(detail.status).toBe(429);
    const rows = await db.select().from(rawResponses).orderBy(asc(rawResponses.id));
    expect(rows).toMatchObject([
      {
        method: "POST",
        url: "https://example.com/jobs",
        requestBody: '{"offset":0}',
        status: 200,
        body: '{"jobPostings":[{}]}',
      },
      { method: "GET", url: "https://example.com/job/1", requestBody: null, status: 429, body: "Too Many Requests" },
    ]);
    expect(rows[0]?.runId).toEqual(rows[1]?.runId);
  });

  test("a NUL character, which PostgreSQL text rejects, is stored as U+FFFD", async () => {
    const { db } = await createDatabase(upgrade);
    const fetch = await startRecording(db, async () => new Response("a\u0000b"));

    expect(await (await fetch("https://example.com")).text()).toBe("a\u0000b");
    const [row] = await db.select({ body: rawResponses.body }).from(rawResponses);
    expect(row?.body).toBe("a\uFFFDb");
  });

  test("each run gets its own run ID and deletes responses past the retention period", async () => {
    const { db } = await createDatabase(upgrade);
    const fetch = async () => new Response("{}");
    await (await startRecording(db, fetch))("https://example.com/old");
    await (await startRecording(db, fetch))("https://example.com/kept");
    const expired = new Date(Date.now() - RAW_RESPONSE_RETENTION_MS - 60_000);
    await db.update(rawResponses).set({ fetchedAt: expired }).where(eq(rawResponses.url, "https://example.com/old"));
    expect(new Set((await db.select().from(rawResponses)).map((row) => row.runId)).size).toBe(2);

    await startRecording(db, fetch);

    expect((await db.select().from(rawResponses)).map((row) => row.url)).toEqual(["https://example.com/kept"]);
  });
});
