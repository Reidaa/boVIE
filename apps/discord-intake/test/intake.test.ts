import { DELIVERIES } from "@bovie/discord-store";
import { upgrade } from "@bovie/discord-store/migrations";
import { serializeOfferEvent } from "@bovie/offer-events";
import type { Pool } from "@bovie/postgres-common";
import { describeWithPostgres, sampleEvent, testDatabases } from "@bovie/test-support";
import { expect, test } from "vitest";
import { handle, type IntakeMessage, receiveMessage, retryDelay } from "../src/intake.ts";

const createDatabase = testDatabases();

describeWithPostgres("with a Discord database", () => {
  test("the receiver commits before it acknowledges", async () => {
    const { pool } = await createDatabase(upgrade);
    const discovered = sampleEvent();
    let acked = 0;
    const message = {
      subject: "offers.business_france.v1",
      data: new TextEncoder().encode(serializeOfferEvent(discovered)),
      async ackAck() {
        const rows = await pool`SELECT event_id FROM ${pool(DELIVERIES)}`;
        expect(rows.map((row) => row.event_id)).toEqual([discovered.event_id]);
        acked += 1;
        return true;
      },
    };
    await receiveMessage(pool, message);
    await receiveMessage(pool, message);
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
  // An invalid event never reaches the database, so no pool is needed.
  expect(await handle({} as Pool, message)).toBe(false);
  expect(delays).toEqual([120_000]);
});
