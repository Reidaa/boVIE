/**
 * NATS behaviour and complete flows through a real JetStream server. Every test that uses the
 * NATS_TEST_URL broker lives in this file, so they run one at a time and do not share the stream. Runs when NATS_TEST_URL points at a
 * disposable server; the database parts also need POSTGRES_TEST_ADMIN_URL.
 */
import { logger } from "@bovie/cli-common";
import { collect as collectBusinessFrance } from "@bovie/collector-business-france/src/collection.ts";
import type { Job } from "@bovie/collector-business-france/src/job.ts";
import { searchParameters } from "@bovie/collector-business-france/src/search.ts";
import { upgrade as upgradeCollector } from "@bovie/collector-store/migrations";
import { collect as collectWorkday } from "@bovie/collector-workday/src/workday.ts";
import { board, fakeFetch, pages, posting } from "@bovie/collector-workday/test/fixtures.ts";
import { CONSUMER_CONFIG, type Discord, ensureConsumer, handle } from "@bovie/discord-notifier/src/notifier.ts";
import { upgrade as upgradeDiscord } from "@bovie/discord-store/migrations";
import { CONSUMER, deleteStream, ensureStream, manager, Publisher, STREAM, STREAM_CONFIG } from "@bovie/nats-client";
import { type OfferEvent, parseOfferEvent } from "@bovie/offer-events";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { type JsMsg, jetstream } from "@nats-io/jetstream";
import { nanos, connect as natsConnect } from "@nats-io/transport-node";
import { afterEach, describe, expect, test, vi } from "vitest";

const URL = process.env.NATS_TEST_URL;

describe.skipIf(!URL)("with a disposable JetStream server", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    const nc = await natsConnect({ servers: URL });
    await deleteStream(await manager(nc));
    await nc.close();
  });

  test("an existing stream keeps its limits", async () => {
    const nc = await natsConnect({ servers: URL });
    try {
      const jsm = await manager(nc);
      // An operator changed the limits; collectors must not undo that.
      await jsm.streams.add({ ...STREAM_CONFIG, max_bytes: 1024 });
      await ensureStream(jsm);
      expect((await jsm.streams.info(STREAM)).config.max_bytes).toBe(1024);
    } finally {
      await nc.close();
    }
  });

  test("the publisher warns about an offer with an unknown country", async () => {
    vi.stubEnv("NATS_URL", URL);
    vi.stubEnv("NATS_USER", undefined);
    vi.stubEnv("NATS_PASSWORD", undefined);
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      await using publisher = await Publisher.open();
      await publisher.publish(sampleEvent("KNOWN"));
      expect(warn).not.toHaveBeenCalled();
      const known = sampleEvent("ABC").offer;
      const elsewhere = { country: "Atlantis", city: "Poseidonis" };
      await publisher.publish(sampleEvent("ABC", { offer: { ...known, locations: [...known.locations, elsewhere] } }));
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toMatchObject({ source: "business_france", source_offer_id: "ABC" });
    } finally {
      warn.mockRestore();
    }
  });

  test("the publisher creates the stream and the broker drops a republished event", async () => {
    vi.stubEnv("NATS_URL", URL);
    vi.stubEnv("NATS_USER", undefined);
    vi.stubEnv("NATS_PASSWORD", undefined);
    const event = sampleEvent();
    {
      await using publisher = await Publisher.open();
      await publisher.publish(event);
      await publisher.publish(event);
    }
    const nc = await natsConnect({ servers: URL });
    try {
      const jsm = await manager(nc);
      const info = await jsm.streams.info(STREAM);
      expect(info.config).toMatchObject({ subjects: ["offers.*.v1"], max_msg_size: 131072, num_replicas: 1 });
      expect(info.state.messages).toBe(1);
      const stored = await jsm.streams.getMessage(STREAM, { seq: 1 });
      expect(stored?.subject).toBe("offers.business_france.v1");
      expect(stored?.header.get("Nats-Msg-Id")).toBe(event.event_id);
      expect(parseOfferEvent(stored!.data)).toEqual(event);
    } finally {
      await nc.close();
    }
  });

  test("the notifier waits for the first collector to create the stream", async () => {
    const nc = await natsConnect({ servers: URL });
    try {
      const jsm = await manager(nc);
      // `--once` has nothing to drain before the stream exists.
      expect(await ensureConsumer(jsm, { wait: false })).toBe(false);
      let done = false;
      const waiting = ensureConsumer(jsm, { streamWaitSeconds: 0.1 }).finally(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);
      await ensureStream(jsm);
      expect(await waiting).toBe(true);
      const info = await jsm.consumers.info(STREAM, CONSUMER);
      expect(info.config.ack_wait).toBe(nanos(120_000));
      expect(info.config.max_ack_pending).toBe(CONSUMER_CONFIG.max_ack_pending);
    } finally {
      await nc.close();
    }
  });
});

/** A Business France offer as the API returns it. */
function businessFranceJob(identity: number): Job {
  return {
    id: identity,
    missionTitle: "Engineer",
    organizationName: "Example",
    countryId: "CA",
    cityName: "Montreal",
    cityAffectation: "Montreal",
    missionStartDate: "2026-06-01",
    missionEndDate: "2027-06-01",
    creationDate: "2026-05-01",
    missionDuration: 12,
    activitySectorN1: "Tech",
    indemnite: 2500,
    contactEmail: "jobs@example.com",
    contactName: "Example",
    specializations: [],
    contactURL: null,
  };
}

describe.skipIf(!URL)("both sources through real JetStream", () => {
  const createDatabase = testDatabases();

  afterEach(async () => {
    vi.unstubAllEnvs();
    const nc = await natsConnect({ servers: URL });
    await deleteStream(await manager(nc));
    await nc.close();
  });

  describeWithPostgres("with disposable databases", () => {
    test("collectors publish, and the notifier posts each offer once despite a lost acknowledgment", async () => {
      vi.stubEnv("NATS_URL", URL);
      vi.stubEnv("NATS_USER", undefined);
      vi.stubEnv("NATS_PASSWORD", undefined);
      const businessFrance = (await createDatabase(upgradeCollector)).db;
      const workday = (await createDatabase(upgradeCollector)).db;
      const discordDb = (await createDatabase(upgradeDiscord)).db;

      const published: OfferEvent[] = [];
      {
        await using publisher = await Publisher.open();
        const publish = async (event: OfferEvent) => {
          await publisher.publish(event);
          published.push(event);
        };
        await collectBusinessFrance(searchParameters({ limit: 1 }), businessFrance, {
          search: () => [1],
          fetchJob: businessFranceJob,
          publish,
        });
        await collectWorkday(workday, fakeFetch(pages([[posting("workday-1")]])), publish, [board()], {
          wait: async () => {},
        });
        // A run that crashed before recording republishes the same event ID.
        await publisher.publish(published[0]!);
      }

      const sent: string[] = [];
      const discord: Discord = {
        webhookUrl: "https://discord.invalid/webhook",
        fetch: (async (input: string | URL | Request) => {
          sent.push(String(input));
          return new Response(null, { status: 204 });
        }) as typeof fetch,
        sleep: async () => {},
      };
      const nc = await natsConnect({ servers: URL });
      try {
        const jsm = await manager(nc);
        // The first collector run created the stream; the notifier adds its consumer.
        expect(await ensureConsumer(jsm)).toBe(true);
        // A short ack wait exercises broker redelivery after a lost consumer acknowledgment.
        await jsm.consumers.update(STREAM, CONSUMER, { ...CONSUMER_CONFIG, ack_wait: nanos(200) });
        const consumer = await jetstream(nc).consumers.get(STREAM, CONSUMER);
        // Read one message at a time: a longer fetch would already see the redelivery.
        const lost = (await consumer.next({ expires: 2000 })) as JsMsg;
        const delivered = (await consumer.next({ expires: 2000 })) as JsMsg;
        expect([lost.info.streamSequence, delivered.info.streamSequence]).toEqual([1, 2]);
        // Post the first offer but lose its acknowledgment.
        const lostAck = { subject: lost.subject, data: lost.data, info: lost.info, ackAck: async () => true, nak() {} };
        expect(await handle(discordDb, discord, lostAck)).toBe(true);
        expect(await handle(discordDb, discord, delivered)).toBe(true);
        const replay = await consumer.next({ expires: 2000 });
        expect(replay?.data).toEqual(lost.data);
        expect(await handle(discordDb, discord, replay!)).toBe(true);
        // Acknowledged messages stay in the stream for other consumers.
        expect((await jsm.streams.info(STREAM)).state.messages).toBe(2);
      } finally {
        await nc.close();
      }

      expect(sent).toHaveLength(2);
    });
  });
});
