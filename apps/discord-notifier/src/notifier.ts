/**
 * Read offer events from the OFFERS stream and post each new discovery to Discord.
 *
 * The CLI calls `consume`. For each message, `handle` records the event, posts it when it is
 * due, records the post, and only then acknowledges the message. A crash before the
 * acknowledgment causes a redelivery; the inbox then shows the post was done. A crash between
 * the post and its record can post the offer twice: Discord delivery is at least once.
 *
 * The broker account of this service may call only the INFO, CREATE and MSG.NEXT APIs of its
 * own consumer and acknowledge its messages, so every call here stays inside those subjects.
 */
import { logFailure, logger } from "@bovie/cli-common";
import { pause } from "@bovie/cli-common/shutdown";
import { markDelivered, record } from "@bovie/discord-store";
import { CONSUMER, manager, STREAM, subject } from "@bovie/nats-client";
import { parseOfferEvent } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import {
  AckPolicy,
  type ConsumerConfig,
  type DeliveryInfo,
  JetStreamApiError,
  type JetStreamManager,
  jetstream,
} from "@nats-io/jetstream";
import { type NatsConnection, nanos } from "@nats-io/transport-node";
import { type Discord, post } from "./delivery.ts";

export type { Discord } from "./delivery.ts";

// A failing message is retried until it succeeds. JetStream keeps it, so a fix deployed
// later still delivers it. The delay doubles from 30 s up to this cap.
export const MAX_RETRY_DELAY = 3600;

// Setting `name` makes nats.js use CONSUMER.CREATE.OFFERS.<CONSUMER>, the only create
// subject this service's account may publish to.
export const CONSUMER_CONFIG: Partial<ConsumerConfig> = {
  name: CONSUMER,
  durable_name: CONSUMER,
  ack_policy: AckPolicy.Explicit,
  ack_wait: nanos(120_000),
  max_ack_pending: 1000,
};

// Seconds between checks for the stream on a broker that no collector used yet.
export const STREAM_WAIT = 30;

/** The parts of a JetStream message that the notifier uses. A `JsMsg` has them all. */
export interface NotifierMessage {
  subject: string;
  data: Uint8Array;
  info: Pick<DeliveryInfo, "deliveryCount" | "streamSequence">;
  ackAck(opts?: { timeout?: number }): Promise<boolean>;
  nak(millis?: number): void;
}

/** Whether JetStream answered that the stream or the consumer does not exist. */
function isNotFound(error: unknown): boolean {
  return error instanceof JetStreamApiError && error.status === 404;
}

/**
 * Create this service's consumer when it is missing. Never change it.
 *
 * The collectors create the stream. On a new broker, the notifier can start first, so it checks for
 * the stream every `streamWaitSeconds`. Returns false when the stream is missing and `wait` is
 * false, or when `signal` aborts the wait.
 */
export async function ensureConsumer(
  jsm: JetStreamManager,
  {
    wait = true,
    streamWaitSeconds = STREAM_WAIT,
    signal,
  }: { wait?: boolean; streamWaitSeconds?: number; signal?: AbortSignal } = {},
): Promise<boolean> {
  for (;;) {
    try {
      await jsm.consumers.info(STREAM, CONSUMER);
      return true;
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
    }
    try {
      await jsm.consumers.add(STREAM, CONSUMER_CONFIG);
      return true;
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
      if (!wait) {
        return false;
      }
    }
    logger.info("Stream %s does not exist yet; checking again in %s s", STREAM, streamWaitSeconds);
    if (!(await pause(streamWaitSeconds, signal))) {
      return false;
    }
  }
}

/** Seconds before the next delivery of a message that failed `deliveries` times. */
export function retryDelay(deliveries: number): number {
  return Math.min(30 * 2 ** (deliveries - 1), MAX_RETRY_DELAY);
}

/**
 * Process one message. Returns false when it failed: the failure is logged and the message is
 * scheduled again with backoff. A rate-limited post is scheduled after Discord's wait, and the
 * handler waits that long before it returns, so the next message does not hit the limit too.
 */
export async function handle(db: Database, discord: Discord, message: NotifierMessage): Promise<boolean> {
  try {
    const event = parseOfferEvent(message.data);
    if (message.subject !== subject(event.source)) {
      throw new Error("Event source does not match its NATS subject");
    }
    if (await record(db, event)) {
      const wait = await post(discord, event);
      if (wait !== undefined) {
        message.nak(wait * 1000);
        logger.warn("Discord answered HTTP 429; waiting %s s", wait);
        await discord.sleep(wait);
        return true;
      }
      await markDelivered(db, event.event_id);
    }
    await message.ackAck({ timeout: 10_000 });
  } catch (error) {
    const deliveries = message.info.deliveryCount;
    logFailure(error, `Discord notification of stream message ${message.info.streamSequence} (delivery ${deliveries})`);
    message.nak(retryDelay(deliveries) * 1000);
    return false;
  }
  return true;
}

/**
 * Receive messages until `signal` aborts or, with `once`, until none is available. Returns
 * false when `once` stops at a failed message, which stays in the stream.
 */
export async function consume(
  nc: NatsConnection,
  db: Database,
  discord: Discord,
  { once = false, signal }: { once?: boolean; signal?: AbortSignal } = {},
): Promise<boolean> {
  // With `once`, a missing stream means there is nothing to drain.
  if (!(await ensureConsumer(await manager(nc), { wait: !once, signal }))) {
    return true;
  }
  const consumer = await jetstream(nc).consumers.get(STREAM, CONSUMER);
  while (!signal?.aborted) {
    const message = await consumer.next({ expires: 2000 });
    if (message === null) {
      if (once) {
        break;
      }
      continue;
    }
    if (!(await handle(db, discord, message)) && once) {
      return false;
    }
  }
  return true;
}
