/**
 * Render offers as Discord cards and post them to the webhook.
 *
 * `notifier.ts` calls `post` once for each offer that is due. Tests call it with a stub `fetch`.
 */
import { logger } from "@bovie/cli-common";
import type { OfferEvent, Source } from "@bovie/offer-events";
import { placesText, truncate } from "@bovie/offer-events";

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

/**
 * The webhook body for one offer: a card with its fields, within Discord's text limits. An offer
 * without display fields gets its company and its places.
 */
export function discordPayload(event: OfferEvent) {
  const { offer } = event;
  let fields: EmbedField[] = offer.fields.map(({ name, value, inline }) => ({ name, value, inline }));
  if (fields.length === 0) {
    fields = [
      { name: "Entreprise", value: truncate(offer.organization, 1024) || "N/A" },
      { name: "Lieu", value: truncate(placesText(offer.locations), 1024) || "N/A" },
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

/** The Discord webhook and the clock that waits out its rate limits. */
export interface Discord {
  webhookUrl: string;
  fetch: typeof globalThis.fetch;
  /** Waits out a rate limit. Tests replace it; the CLI makes it end early on a stop. */
  sleep: (seconds: number) => Promise<unknown>;
}

/**
 * Post the card of `event`. Returns undefined when Discord saved it, or the seconds Discord
 * asks to wait when it is rate limited. Throws when Discord or the network fails.
 */
export async function post(discord: Discord, event: OfferEvent): Promise<number | undefined> {
  // wait=true makes Discord confirm the message was saved before it answers.
  const url = new URL(discord.webhookUrl);
  url.searchParams.set("wait", "true");
  const response = await discord.fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(discordPayload(event)),
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 429) {
    return seconds(response.headers.get("Retry-After") ?? "1");
  }
  if (!response.ok) {
    // Log only the status: the webhook URL is a secret.
    logger.warn("Discord answered HTTP %s", response.status);
    throw new HttpStatusError(response.status);
  }
  return undefined;
}
