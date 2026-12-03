import { deliveries } from "@bovie/discord-store";
import { upgrade } from "@bovie/discord-store/migrations";
import { serializeOfferEvent } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { handle, type IntakeMessage, receiveMessage, retryDelay } from "../src/intake.ts";

const createDatabase = testDatabases();

describeWithPostgres("with a Discord database", () => {
  test("the receiver commits before it acknowledges", async () => {
    const { db } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    let acked = 0;
    const message = {
      subject: "offers.business_france.v1",
      data: new TextEncoder().encode(serializeOfferEvent(discovered)),
      async ackAck() {
        const rows = await db.select({ eventId: deliveries.eventId }).from(deliveries);
        expect(rows.map((row) => row.eventId)).toEqual([discovered.event_id]);
        acked += 1;
        return true;
      },
    };
    await receiveMessage(db, message);
    await receiveMessage(db, message);
    expect(acked).toBe(2);
  });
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

test("a failed message is retained with backoff", async () => {
  const delays: (number | undefined)[] = [];
  const message: IntakeMessage = {
    subject: "offers.workday.v1",
    data: new TextEncoder().encode('{"version": 1}'),
    info: { deliveryCount: 3, streamSequence: 42 },
    ackAck: async () => true,
    nak: (millis) => {
      delays.push(millis);
    },
  };
  // An invalid event never reaches the database, so no db is needed.
  expect(await handle({} as Database, message)).toBe(false);
  expect(delays).toEqual([120_000]);
});
