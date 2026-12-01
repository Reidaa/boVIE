import { accept, DELIVERIES } from "@bovie/discord-store";
import { upgrade } from "@bovie/discord-store/migrations";
import type { Pool } from "@bovie/postgres-common";
import type { OfferEvent, Source } from "@bovie/offer-events";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { afterEach, expect, test, vi } from "vitest";
import { deliverOne, discordPayload, HttpStatusError } from "../src/delivery.ts";

const WEBHOOK = "https://discord.invalid/webhook";
const createDatabase = testDatabases();

afterEach(() => {
  vi.restoreAllMocks();
});

/** A fetch stub that records each request and answers with `respond`. */
function stubFetch(respond: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

/** Capture the log lines written to stdout and stderr. */
function captureLogs() {
  const lines: string[] = [];
  const capture = (chunk: unknown) => lines.push(String(chunk)) > 0;
  vi.spyOn(process.stdout, "write").mockImplementation(capture);
  vi.spyOn(process.stderr, "write").mockImplementation(capture);
  return lines;
}

async function delivery(pool: Pool, event: OfferEvent) {
  const [row] = await pool`SELECT * FROM ${pool(DELIVERIES)} WHERE event_id = ${event.event_id}`;
  return row;
}

describeWithPostgres("with a Discord database", () => {
  test("a Discord outage, then success", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(pool, discovered);
    const statuses = [503, 204];
    const { fetch, requests } = stubFetch(() => new Response(null, { status: statuses.shift() }));

    await expect(deliverOne(pool, fetch, WEBHOOK)).rejects.toThrow(HttpStatusError);
    expect((await delivery(pool, discovered))?.completed_at).toBeNull();
    await pool`UPDATE ${pool(DELIVERIES)} SET available_at = ${new Date(Date.now() - 1000)}`;
    expect(await deliverOne(pool, fetch, WEBHOOK)).toBe(true);
    expect(await deliverOne(pool, fetch, WEBHOOK)).toBe(false);
    expect(requests).toHaveLength(2);
  });

  test("delivery waits for Discord to save the message", async () => {
    // Without wait=true, Discord can answer 204 for a message it did not save.
    const { pool } = await createDatabase(upgrade);
    await accept(pool, sampleEvent());
    const { fetch, requests } = stubFetch(() => Response.json({ id: "1" }));
    expect(await deliverOne(pool, fetch, WEBHOOK)).toBe(true);
    expect(new URL(requests[0]!.url).searchParams.get("wait")).toBe("true");
  });

  test("a lost lease after sending is logged", async () => {
    // Another worker owns the delivery now, so Discord may get the message twice.
    const { pool } = await createDatabase(upgrade);
    await accept(pool, sampleEvent());
    const { fetch } = stubFetch(async () => {
      await pool`UPDATE ${pool(DELIVERIES)} SET claim_token = gen_random_uuid()`;
      return new Response(null, { status: 200 });
    });
    const logs = captureLogs();
    expect(await deliverOne(pool, fetch, WEBHOOK)).toBe(true);
    expect(logs.some((line) => line.includes("lease"))).toBe(true);
  });

  test("a rate-limited delivery waits for Discord", async () => {
    // Discord answers 429 with Retry-After; sending sooner only extends the limit.
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    await accept(pool, discovered);
    const waits: number[] = [];
    const { fetch } = stubFetch(() => new Response(null, { status: 429, headers: { "Retry-After": "7" } }));
    const logs = captureLogs();
    const sleep = async (seconds: number) => {
      waits.push(seconds);
    };
    expect(await deliverOne(pool, fetch, WEBHOOK, { sleep })).toBe(true);
    expect(waits).toEqual([7]);
    expect(logs.some((line) => line.includes("429"))).toBe(true);
    const row = (await delivery(pool, discovered))!;
    expect(row.completed_at).toBeNull();
    expect((row.available_at as Date).getTime()).toBeGreaterThanOrEqual(Date.now() + 5000);
  });

  test.each([400, 302])("a rejected delivery logs HTTP %i without the webhook", async (status) => {
    // Error messages contain the webhook URL, so failures log only the status.
    const { pool } = await createDatabase(upgrade);
    await accept(pool, sampleEvent());
    const { fetch } = stubFetch(() => new Response(null, { status }));
    const logs = captureLogs();
    await expect(deliverOne(pool, fetch, WEBHOOK)).rejects.toThrow(HttpStatusError);
    expect(logs.some((line) => line.includes(`HTTP ${status}`))).toBe(true);
    expect(logs.some((line) => line.includes("discord.invalid"))).toBe(false);
  });
});

test.each<[Source, string]>([
  ["business_france", "Business France"],
  ["workday", "Workday"],
])("the card footer names the source (%s)", (source, label) => {
  const embed = discordPayload(sampleEvent("ABC", { source })).embeds[0];
  expect(embed?.footer).toEqual({ text: label });
});

test("a card with its footer fits Discord's text limit", () => {
  const { offer } = sampleEvent();
  const event = sampleEvent("ABC", {
    offer: { ...offer, fields: Array.from({ length: 10 }, () => ({ name: "Notes", value: "x".repeat(1024) })) },
  });
  const embed = discordPayload(event).embeds[0]!;
  const text = [embed.title, embed.footer.text, ...embed.fields.flatMap((field) => [field.name, field.value])];
  expect(text.reduce((total, part) => total + part.length, 0)).toBeLessThanOrEqual(6000);
});
