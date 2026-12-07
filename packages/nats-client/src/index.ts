/**
 * NATS settings shared by the broker clients: the connection, the OFFERS stream and its
 * consumer names, and the publisher that the collectors use. The publisher warns about offers
 * with an unknown country, for every collector.
 */
import { logger } from "@bovie/cli-common";
import type { OfferEvent, Source } from "@bovie/offer-events";
import { serializeOfferEvent } from "@bovie/offer-events";
import {
  DiscardPolicy,
  JetStreamApiCodes,
  JetStreamApiError,
  type JetStreamClient,
  type JetStreamManager,
  jetstream,
  jetstreamManager,
  RetentionPolicy,
  StorageType,
  type StreamConfig,
} from "@nats-io/jetstream";
import { type NatsConnection, nanos, connect as natsConnect } from "@nats-io/transport-node";

export const STREAM = "OFFERS";
// discord-notifier's durable consumer. It keeps the name of the former discord-intake service:
// a new consumer would replay the stream, which holds offers older than the Discord inbox.
export const CONSUMER = "discord-intake";

// Limits retention keeps acknowledged messages, so several consumers can read the stream and a
// new consumer can replay the retained history.
export const STREAM_CONFIG: Partial<StreamConfig> & { name: string } = {
  name: STREAM,
  subjects: ["offers.*.v1"],
  storage: StorageType.File,
  retention: RetentionPolicy.Limits,
  max_age: nanos(90 * 24 * 60 * 60 * 1000),
  discard: DiscardPolicy.New,
  max_bytes: 1024 * 1024 * 1024,
  max_msg_size: 131072,
  duplicate_window: nanos(120 * 1000),
  num_replicas: 1,
};

export function subject(source: Source | string): string {
  return `offers.${source}.v1`;
}

/**
 * Connect with NATS_URL, NATS_USER and NATS_PASSWORD. Replies arrive on `_INBOX.<user>.>`,
 * the only inbox each account may subscribe to.
 */
export function connect(): Promise<NatsConnection> {
  const user = process.env.NATS_USER || undefined;
  return natsConnect({
    servers: process.env.NATS_URL || "nats://127.0.0.1:4222",
    user,
    pass: process.env.NATS_PASSWORD || undefined,
    inboxPrefix: user ? `_INBOX.${user}` : "_INBOX",
    timeout: 5000,
  });
}

/**
 * A JetStream manager that skips the `$JS.API.INFO` check. The service accounts may call only
 * the API subjects of their own stream or consumer.
 */
export function manager(nc: NatsConnection): Promise<JetStreamManager> {
  return jetstreamManager(nc, { checkAPI: false });
}

/** Whether `error` is JetStream's answer for a stream that does not exist. */
export function isStreamNotFound(error: unknown): boolean {
  return error instanceof JetStreamApiError && error.code === JetStreamApiCodes.StreamNotFound;
}

/**
 * Create the offer stream when it is missing. Never change an existing one.
 *
 * Collectors call this before they publish. Their accounts can create the stream but not
 * update it, so an operator changes its limits with the nats-setup account.
 */
export async function ensureStream(jsm: JetStreamManager): Promise<void> {
  try {
    await jsm.streams.info(STREAM);
  } catch (error) {
    if (!isStreamNotFound(error)) {
      throw error;
    }
    // When two collectors create it at once, both calls succeed: JetStream accepts a create
    // with the same configuration.
    await jsm.streams.add(STREAM_CONFIG);
  }
}

/** Delete the offer stream if it exists. Only tests and operators call this. */
export async function deleteStream(jsm: JetStreamManager): Promise<void> {
  try {
    await jsm.streams.delete(STREAM);
  } catch (error) {
    if (!isStreamNotFound(error)) {
      throw error;
    }
  }
}

/**
 * Publish events and wait for each JetStream acknowledgment. Open it with
 * `await using publisher = await Publisher.open()`, so the connection closes on every exit.
 */
export class Publisher implements AsyncDisposable {
  readonly #nc: NatsConnection;
  readonly #js: JetStreamClient;
  readonly #timeout: number;

  private constructor(nc: NatsConnection, js: JetStreamClient, timeout: number) {
    this.#nc = nc;
    this.#js = js;
    this.#timeout = timeout;
  }

  /** Connect and create the stream when it is missing. `timeout` bounds each publish, in ms. */
  static async open({ timeout = 10_000 }: { timeout?: number } = {}): Promise<Publisher> {
    const nc = await connect();
    try {
      await ensureStream(await manager(nc));
    } catch (error) {
      await nc.close();
      throw error;
    }
    return new Publisher(nc, jetstream(nc, { timeout }), timeout);
  }

  /**
   * Publish one event. Its event ID is the `Nats-Msg-Id`, so the broker drops a republish.
   * An offer with a place of unknown country (country "") is published, with a warning, so
   * every collector reports the source values it could not map to an ISO code.
   */
  async publish(event: OfferEvent): Promise<void> {
    if (event.offer.locations.some((place) => !place.country)) {
      logger.warn(
        { source: event.source, source_offer_id: event.source_offer_id, url: event.offer.url },
        "Offer %s from %s has a place with an unknown country",
        event.source_offer_id,
        event.source,
      );
    }
    await this.#js.publish(subject(event.source), serializeOfferEvent(event), {
      msgID: event.event_id,
      timeout: this.#timeout,
    });
  }

  async close(): Promise<void> {
    await this.#nc.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
