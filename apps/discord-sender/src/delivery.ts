/**
 * Render and send queued Discord messages.
 *
 * The CLI calls `deliverPending`, which calls `deliverOne` until the queue is empty or the
 * service stops. Tests call `deliverOne` with a stub `fetch`.
 */
import { logFailure, logger } from "@bovie/cli-common";
import { pause } from "@bovie/cli-common/shutdown";
import { DELIVERIES } from "@bovie/discord-store";
import { createOfferEvent, type OfferEvent, type OfferEventInput, type Source, truncate } from "@bovie/offer-events";
import type { Pool } from "@bovie/postgres-common";
import { claim, finish, retryLater } from "@bovie/postgres-common/queue";

// The card footer names the source, so readers can tell where an offer came from.
export const SOURCE_LABELS: Record<Source, string> = {
  business_france: "Business France",
  workday: "Workday",
};

/** Discord answered with a status other than 2xx. The message holds no webhook URL. */
export class HttpStatusError extends Error {
  override name = "HttpStatusError";
  readonly status: number;

  constructor(status: number) {
    super(`Discord answered HTTP ${status}`);
    this.status = status;
  }
}

export interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

/** The number of characters (code points) in `text`, the unit of `truncate` and the limits. */
function length(text: string): number {
  return Array.from(text).length;
}

/** The webhook body for one offer: a card with its fields, within Discord's text limits. */
export function discordPayload(event: OfferEvent) {
  const { offer } = event;
  let fields: EmbedField[] = offer.fields.map(({ name, value, inline }) => ({ name, value, inline }));
  if (fields.length === 0) {
    fields = [
      { name: "Entreprise", value: truncate(offer.organization, 1024) || "N/A" },
      { name: "Lieu", value: truncate(`${offer.city}, ${offer.country}`, 1024) },
    ];
  }
  const footer = SOURCE_LABELS[event.source];
  // Discord's aggregate embed text limit is 6000 characters.
  let remaining = 6000 - length(offer.title) - length(footer);
  const bounded: EmbedField[] = [];
  for (const field of fields) {
    const available = remaining - length(field.name);
    if (available <= 0) {
      break;
    }
    field.value = truncate(field.value, available);
    remaining -= length(field.name) + length(field.value);
    bounded.push(field);
  }
  return {
    username: "boVIE",
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        title: offer.title,
        url: offer.url,
        color: 341401,
        fields: bounded,
        footer: { text: footer },
      },
    ],
  };
}

/** The seconds of a Retry-After header. Throws when it is not a number. */
function seconds(text: string): number {
  const value = Number(text);
  if (text.trim() === "" || Number.isNaN(value)) {
    throw new Error("Discord sent an invalid Retry-After header");
  }
  return value;
}

export interface DeliverOptions {
  /** Waits out a rate limit. Tests replace it; the CLI makes it end early on a stop. */
  sleep?: (seconds: number) => Promise<unknown>;
}

/**
 * Claim the oldest pending delivery and post it to `webhookUrl`. Returns false when nothing
 * is pending. Throws when Discord or the network fails; the delivery is retried later.
 */
export async function deliverOne(
  pool: Pool,
  fetch: typeof globalThis.fetch,
  webhookUrl: string,
  { sleep = pause }: DeliverOptions = {},
): Promise<boolean> {
  const work = await claim(pool, DELIVERIES);
  if (work === null) {
    return false;
  }
  let response: Response;
  try {
    // wait=true makes Discord confirm the message was saved before it answers.
    const url = new URL(webhookUrl);
    url.searchParams.set("wait", "true");
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(discordPayload(createOfferEvent(work.payload as OfferEventInput))),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    await retryLater(pool, DELIVERIES, work);
    throw error;
  }
  if (response.status === 429) {
    // Wait as long as Discord asks; sending sooner only extends the limit.
    const wait = seconds(response.headers.get("Retry-After") ?? "1");
    await retryLater(pool, DELIVERIES, work, { delaySeconds: wait });
    logger.warn("Discord answered HTTP 429; waiting %s s", wait);
    await sleep(wait);
    return true;
  }
  if (!response.ok) {
    // Log only the status: the webhook URL is a secret.
    logger.warn("Discord answered HTTP %s", response.status);
    await retryLater(pool, DELIVERIES, work);
    throw new HttpStatusError(response.status);
  }
  if (!(await finish(pool, DELIVERIES, work))) {
    logger.warn("Delivery %s was sent after its lease expired; Discord may show it twice", work.eventId);
  }
  return true;
}

/**
 * Send pending deliveries until `signal` aborts or, with `once`, until none is pending.
 * Returns false when `once` stops at a failed delivery, which stays pending.
 */
export async function deliverPending(
  pool: Pool,
  fetch: typeof globalThis.fetch,
  webhookUrl: string,
  { once = false, signal }: { once?: boolean; signal?: AbortSignal } = {},
): Promise<boolean> {
  const sleep = (seconds: number) => pause(seconds, signal);
  while (!signal?.aborted) {
    let processed: boolean;
    try {
      processed = await deliverOne(pool, fetch, webhookUrl, { sleep });
    } catch (error) {
      logFailure(error, "Discord delivery");
      if (once) {
        return false;
      }
      processed = false;
    }
    if (!processed) {
      if (once) {
        break;
      }
      await sleep(1);
    }
  }
  return true;
}
