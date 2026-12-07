/**
 * The deployment's broker accounts (deploy/nats.conf) allow each service exactly the NATS calls
 * it makes. Runs when NATS_AUTH_TEST_URL points at a disposable broker with that configuration
 * and its documented local passwords.
 */
import { ensureConsumer } from "@bovie/discord-notifier/src/notifier.ts";
import { CONSUMER, connect, deleteStream, ensureStream, manager, STREAM, subject } from "@bovie/nats-client";
import { type Source, serializeOfferEvent } from "@bovie/offer-events";
import { sampleEvent } from "@bovie/test-support";
import { jetstream } from "@nats-io/jetstream";
import { type NatsConnection, connect as natsConnect } from "@nats-io/transport-node";
import { afterEach, describe, expect, test, vi } from "vitest";

const URL = process.env.NATS_AUTH_TEST_URL;

const PASSWORDS: Record<string, string> = {
  "nats-setup": "local-nats-setup",
  "collector-business-france": "local-nats-collector-business-france",
  "collector-workday": "local-nats-collector-workday",
  "discord-notifier": "local-nats-discord-notifier",
};

/** Connect as `user` the way the services do: through the environment. */
function connectAs(user: string): Promise<NatsConnection> {
  vi.stubEnv("NATS_URL", URL);
  vi.stubEnv("NATS_USER", user);
  vi.stubEnv("NATS_PASSWORD", PASSWORDS[user]);
  return connect();
}

describe.skipIf(!URL)("deployment NATS permissions", () => {
  const connections: NatsConnection[] = [];

  afterEach(async () => {
    for (const nc of connections.splice(0)) {
      await nc.close();
    }
    const admin = await connectAs("nats-setup");
    await deleteStream(await manager(admin));
    await admin.close();
    vi.unstubAllEnvs();
  });

  test("each service can do its own work and acknowledgments are durable", async () => {
    // On an empty broker, the collectors create the stream themselves.
    const sources: [Source, string][] = [
      ["business_france", "collector-business-france"],
      ["workday", "collector-workday"],
    ];
    for (const [source, user] of sources) {
      const nc = await connectAs(user);
      connections.push(nc);
      await ensureStream(await manager(nc));
      await jetstream(nc).publish(subject(source), serializeOfferEvent(sampleEvent("ABC", { source })));
    }
    const receiver = await connectAs("discord-notifier");
    connections.push(receiver);
    expect(await ensureConsumer(await manager(receiver))).toBe(true);
    const consumer = await jetstream(receiver).consumers.get(STREAM, CONSUMER);
    for (let received = 0; received < sources.length; received++) {
      const message = await consumer.next({ expires: 2000 });
      expect(message).not.toBeNull();
      expect(await message!.ackAck({ timeout: 2000 })).toBe(true);
    }
  });

  test.each([
    [
      "collector-business-france",
      [
        "offers.workday.v1",
        "_INBOX.discord-notifier.>",
        "$JS.API.STREAM.UPDATE.OFFERS",
        "$JS.API.STREAM.DELETE.OFFERS",
        "$JS.API.STREAM.CREATE.OTHER",
      ],
    ],
    ["discord-notifier", ["$JS.API.CONSUMER.CREATE.OFFERS.other", "$JS.API.CONSUMER.DELETE.OFFERS.discord-intake"]],
  ])("%s can create only its own objects and change nothing", async (user, denied) => {
    const nc = await natsConnect({ servers: URL, user, pass: PASSWORDS[user] });
    connections.push(nc);
    const violations: string[] = [];
    (async () => {
      for await (const status of nc.status()) {
        if (status.type === "error") {
          violations.push(String(status.error).toLowerCase());
        }
      }
    })();
    for (const deniedSubject of denied) {
      if (deniedSubject.startsWith("_INBOX.")) {
        nc.subscribe(deniedSubject);
      } else {
        nc.publish(deniedSubject, "not permitted");
      }
    }
    await nc.flush();
    await vi.waitFor(() => expect(violations).toHaveLength(denied.length), { timeout: 2000 });
    for (const deniedSubject of denied) {
      expect(violations.some((error) => error.includes(`"${deniedSubject.toLowerCase()}"`))).toBe(true);
    }
  });
});
