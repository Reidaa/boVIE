import { upgrade } from "@bovie/discord-store/migrations";
import { type OfferEvent, serializeOfferEvent } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { afterEach, expect, test, vi } from "vitest";
import { type Discord, handle, type NotifierMessage, retryDelay } from "../src/notifier.ts";

const WEBHOOK = "https://discord.invalid/webhook";
const createDatabase = testDatabases();

afterEach(() => {
  vi.restoreAllMocks();
});

/** A stream message that records in `calls` what the handler does with it. */
function streamMessage(event: OfferEvent | string, deliveryCount = 1, calls: string[] = []) {
  const message: NotifierMessage = {
    subject: "offers.business_france.v1",
    data: new TextEncoder().encode(typeof event === "string" ? event : serializeOfferEvent(event)),
    info: { deliveryCount, streamSequence: 42 },
    async ackAck() {
      calls.push("ack");
      return true;
    },
    nak(millis) {
      calls.push(`nak ${millis}`);
    },
  };
  return { message, calls };
}

/** Capture the log lines written to stdout and stderr. */
function captureLogs() {
  const lines: string[] = [];
  const capture = (chunk: unknown) => lines.push(String(chunk)) > 0;
  vi.spyOn(process.stdout, "write").mockImplementation(capture);
  vi.spyOn(process.stderr, "write").mockImplementation(capture);
  return lines;
}

/** A Discord webhook whose stub fetch answers with `respond` and records each request. */
function stubDiscord(respond: (request: Request) => Response, calls: string[] = []) {
  const requests: Request[] = [];
  const waits: number[] = [];
  const discord: Discord = {
    webhookUrl: WEBHOOK,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      calls.push("post");
      return respond(request);
    }) as typeof globalThis.fetch,
    sleep: async (seconds: number) => {
      waits.push(seconds);
    },
  };
  return { discord, requests, waits };
}

describeWithPostgres("with a Discord database", () => {
  test("a new offer is posted, then acknowledged", async () => {
    const { db } = await createDatabase(upgrade);
    const { message, calls } = streamMessage(sampleEvent());
    const { discord, requests } = stubDiscord(() => Response.json({ id: "1" }), calls);

    expect(await handle(db, discord, message)).toBe(true);

    expect(calls).toEqual(["post", "ack"]);
    // Without wait=true, Discord can answer 204 for a message it did not save.
    expect(new URL(requests[0]!.url).searchParams.get("wait")).toBe("true");
  });

  test("a redelivered offer is acknowledged without a second post", async () => {
    // The broker redelivers a message whose acknowledgment was lost.
    const { db } = await createDatabase(upgrade);
    const { message, calls } = streamMessage(sampleEvent());
    const { discord } = stubDiscord(() => new Response(null, { status: 204 }), calls);

    await handle(db, discord, message);
    await handle(db, discord, message);

    expect(calls).toEqual(["post", "ack", "ack"]);
  });

  test("an update is acknowledged without a post", async () => {
    const { db } = await createDatabase(upgrade);
    const { message, calls } = streamMessage(sampleEvent("ABC", { type: "updated" }));
    const { discord } = stubDiscord(() => new Response(null, { status: 204 }), calls);

    expect(await handle(db, discord, message)).toBe(true);

    expect(calls).toEqual(["ack"]);
  });

  test("a Discord outage keeps the offer with backoff, then posts it", async () => {
    const { db } = await createDatabase(upgrade);
    const event = sampleEvent();
    const statuses = [503, 204];
    const calls: string[] = [];
    const { discord } = stubDiscord(() => new Response(null, { status: statuses.shift() }), calls);
    captureLogs();

    expect(await handle(db, discord, streamMessage(event, 3, calls).message)).toBe(false);
    expect(await handle(db, discord, streamMessage(event, 4, calls).message)).toBe(true);

    // The third delivery waits 30 s * 2^2.
    expect(calls).toEqual(["post", "nak 120000", "post", "ack"]);
  });

  test("a rate-limited offer waits as long as Discord asks", async () => {
    // Discord answers 429 with Retry-After; sending sooner only extends the limit.
    const { db } = await createDatabase(upgrade);
    const { message, calls } = streamMessage(sampleEvent());
    const { discord, waits } = stubDiscord(
      () => new Response(null, { status: 429, headers: { "Retry-After": "7" } }),
      calls,
    );
    const logs = captureLogs();

    expect(await handle(db, discord, message)).toBe(true);

    expect(calls).toEqual(["post", "nak 7000"]);
    expect(waits).toEqual([7]);
    expect(logs.some((line) => line.includes("429"))).toBe(true);
  });

  test.each([400, 302])("a rejected offer logs HTTP %i without the webhook", async (status) => {
    // Error messages contain the webhook URL, so failures log only the status.
    const { db } = await createDatabase(upgrade);
    const { message } = streamMessage(sampleEvent());
    const { discord } = stubDiscord(() => new Response(null, { status }));
    const logs = captureLogs();

    expect(await handle(db, discord, message)).toBe(false);

    expect(logs.some((line) => line.includes(`HTTP ${status}`))).toBe(true);
    expect(logs.some((line) => line.includes("discord.invalid"))).toBe(false);
  });
});

test("an invalid message is kept with backoff", async () => {
  const { message, calls } = streamMessage('{"version": 1}', 3);
  const { discord, requests } = stubDiscord(() => new Response(null, { status: 204 }));
  captureLogs();
  // An invalid event never reaches the database, so no db is needed.
  expect(await handle({} as Database, discord, message)).toBe(false);
  expect(calls).toEqual(["nak 120000"]);
  expect(requests).toHaveLength(0);
});

test.each([
  [1, 30],
  [2, 60],
  [5, 480],
  [8, 3600],
  [50, 3600],
])("failed messages back off up to an hour (delivery %i waits %i s)", (deliveries, delay) => {
  expect(retryDelay(deliveries)).toBe(delay);
});
