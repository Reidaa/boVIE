/**
 * Workday collection: one run scans every configured company board.
 *
 * The CLI calls `collect` once per run. `loadBoards` parses WORKDAY_BOARDS and `normalize`
 * turns one job detail into an OfferEvent.
 */
import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { logger } from "@bovie/cli-common";
import { recordPage, requireRecentResults, SourceSilent, seen } from "@bovie/collector-store";
import {
  COUNTRIES,
  cleanCity,
  countryName,
  createOfferEvent,
  type DisplayField,
  type Location,
  type OfferEvent,
  truncate,
} from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { ZodError, z } from "zod";
import {
  type Board,
  boardSchema,
  detailResponseSchema,
  type JobDetail,
  jobId,
  type Posting,
  postingSchema,
  searchResponseSchema,
} from "./api.ts";

// Workday rejects a larger page with 400.
export const PAGE_SIZE = 20;
export const TIMEOUT_MS = 15_000;
/** Answers that mean "try again later": rate limit and gateway or overload errors. */
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
const MAX_RETRIES = 3;
/** The backoff limit of the first retry; it doubles on each retry. */
const BACKOFF_BASE_MS = 2000;
/** The longest Retry-After delay the collector accepts. */
const MAX_RETRY_AFTER_MS = 60_000;

/** The subset of the global `fetch` that the collector uses. Tests pass a stub. */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
export type Publish = (event: OfferEvent) => Promise<void>;

export interface CollectOptions {
  /** Maximum job postings to inspect per board. */
  limit?: number;
  /** Runs before each request. The default waits one second, to be gentle with Workday. */
  wait?: () => Promise<void>;
  /** Waits `ms` milliseconds before a retry. Tests pass a stub. */
  sleep?: (ms: number) => Promise<unknown>;
  /** A number in [0, 1) that picks the jittered backoff delay. Tests pass a constant. */
  random?: () => number;
}

type Retry = Required<Pick<CollectOptions, "sleep" | "random">>;

/** At least one board failed; the others were still collected. */
export class CollectionFailed extends Error {
  override name = "CollectionFailed";
}

/** WORKDAY_BOARDS is not a JSON list of at least one valid board. */
export class InvalidBoards extends Error {
  override name = "InvalidBoards";
}

/** A Workday request failed: no response, or a status outside 2xx. */
export class HttpError extends Error {
  override name = "HttpError";
  readonly status: number | undefined;

  constructor(message: string, { status, cause }: { status?: number; cause?: unknown } = {}) {
    super(message, { cause });
    this.status = status;
  }
}

/** Workday answered with a well-formed response that does not fit the request. */
export class UnexpectedResponse extends Error {
  override name = "UnexpectedResponse";
}

/** Parse the JSON list of boards from WORKDAY_BOARDS; it must not be empty. Throws InvalidBoards. */
export function loadBoards(text: string): Board[] {
  let boards: Board[] = [];
  if (text.trim()) {
    try {
      boards = z.array(boardSchema).parse(JSON.parse(text));
    } catch (error) {
      const message = error instanceof ZodError ? z.prettifyError(error) : String(error);
      throw new InvalidBoards(message, { cause: error });
    }
  }
  if (boards.length === 0) {
    throw new InvalidBoards("WORKDAY_BOARDS must be a JSON list of at least one board");
  }
  return boards;
}

const ENGLISH_COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The city of a Workday `location`. Boards add the country and the region in their own order
 * ("US, CA, Santa Clara", "Israel, Yokneam", "Seattle, WA"), so the parts that name the
 * country `code` or are a two-letter region code are dropped. Longer abbreviations ("NYC") stay.
 */
function locationCity(location: string | null, code: string): string {
  const countryNames = code
    ? new Set([code, ENGLISH_COUNTRY_NAMES.of(code), countryName(code)].map((name) => name?.toLowerCase()))
    : new Set<string>();
  const parts = (location ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !countryNames.has(part.toLowerCase()) && !/^[A-Z]{2}$/.test(part));
  return cleanCity(parts.join(", "));
}

const COUNTRY_CODES = new Set(COUNTRIES.map((country) => country.countryId));

/** ISO codes by lower-case English and French country name ("spain", "espagne"). */
const CODES_BY_COUNTRY_NAME = new Map(
  [...COUNTRY_CODES].flatMap((code) =>
    [ENGLISH_COUNTRY_NAMES.of(code), countryName(code)].map((name) => [name?.toLowerCase(), code] as const),
  ),
);

/**
 * The country that a Workday `location` names: a part that is a country name ("Spain, Remote"),
 * or a first part that is a code ("US, MA, Westford"). Null when it names none
 * ("Nashville, TN": a last part is a region, not a country).
 */
function locationCountry(location: string): string | null {
  const parts = location.split(",").map((part) => part.trim());
  for (const part of parts) {
    const code = CODES_BY_COUNTRY_NAME.get(part.toLowerCase());
    if (code) {
      return code;
    }
  }
  return COUNTRY_CODES.has(parts[0] ?? "") ? (parts[0] as string) : null;
}

/**
 * The job's places, the primary one first. Workday gives a country code for the primary
 * location only, so each additional location takes the country it names, or else the primary
 * one. Places with the same country and city appear once.
 */
function jobLocations(job: JobDetail, country: string): Location[] {
  const places = [{ country, city: locationCity(job.location, country) }];
  for (const location of job.additionalLocations) {
    const code = locationCountry(location) ?? country;
    places.push({ country: code, city: locationCity(location, code) });
  }
  const seen = new Set<string>();
  return places.filter((place) => {
    const key = `${place.country}\n${place.city}`;
    return !seen.has(key) && seen.add(key);
  });
}

/** The discovery event of the job at `externalPath` on `board`. */
export function normalize(board: Board, externalPath: string, job: JobDetail): OfferEvent {
  const country = job.jobRequisitionLocation?.country?.alpha2Code ?? "";
  const locations = jobLocations(job, country);
  const countries = [...new Set(locations.map((place) => place.country).filter(Boolean))];
  const fields: Pick<DisplayField, "name" | "value">[] = [
    { name: "Entreprise", value: truncate(board.company, 1024) },
    {
      name: "Lieu",
      value: truncate([job.location, ...job.additionalLocations].filter(Boolean).join(", "), 1024) || "N/A",
    },
  ];
  if (countries.length) {
    fields.push({ name: "Pays", value: truncate(countries.map(countryName).join(", "), 1024) });
  }
  for (const [name, value] of [
    ["Publié le", job.startDate],
    ["Contrat", job.timeType],
    ["Date limite", job.endDate],
    ["Référence", job.jobReqId],
  ] as const) {
    if (value) {
      fields.push({ name, value: truncate(value, 1024) });
    }
  }
  return createOfferEvent({
    type: "discovered",
    source: "workday",
    source_offer_id: `${board.name}/${job.jobPostingId}`,
    offer: {
      title: truncate(job.title.trim(), 256),
      organization: board.company,
      country,
      city: locations[0]?.city ?? "",
      url: `${board.origin}/${board.site}${externalPath}`,
      fields,
      locations,
    },
  });
}

/** The checkpoint key of a board scan: a hash of the board's API URL, filters and limit. */
export function scanId(board: Board, limit: number): string {
  const key = JSON.stringify([board.apiUrl, board.searchText, board.appliedFacets, limit]);
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Send one Workday request. It does not follow redirects and each attempt times out after 15
 * seconds. A 429, 502, 503 or 504 answer is retried up to MAX_RETRIES times: after its
 * Retry-After seconds (at most 60 s), or else after a random delay up to 2 s, 4 s, then 8 s
 * ("full jitter"), so that collectors that were limited together do not retry together.
 * The last answer is returned as is.
 */
async function send(fetch: Fetch, retry: Retry, url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: { Accept: "application/json", ...init.headers },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new HttpError(`${init.method ?? "GET"} ${url} failed`, { cause: error });
    }
    if (!RETRY_STATUSES.has(response.status) || attempt >= MAX_RETRIES) {
      return response;
    }
    await response.body?.cancel().catch(() => {});
    const delay = retryAfter(response) ?? retry.random() * BACKOFF_BASE_MS * 2 ** attempt;
    logger.warn("Workday returned %s for %s; retrying in %s ms", response.status, url, Math.round(delay));
    await retry.sleep(delay);
  }
}

/** The Retry-After delay in milliseconds, capped at 60 s. Undefined when absent or not in seconds. */
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get("Retry-After")?.trim();
  if (!value || !/^\d+$/.test(value)) {
    return undefined;
  }
  return Math.min(Number(value) * 1000, MAX_RETRY_AFTER_MS);
}

/** The response body as JSON. Throws HttpError for a status outside 2xx or a failed read. */
async function readJson(response: Response, url: string): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new HttpError(`Workday returned ${response.status} for ${url}`, { status: response.status });
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw error;
    }
    throw new HttpError(`Reading ${url} failed`, { cause: error });
  }
}

/**
 * The entries of a search page that are valid postings. Workday has listed an entry without
 * title and path; such an entry is logged and skipped, and raw_responses keeps the page.
 */
function validPostings(board: Board, entries: unknown[], offset: number): Posting[] {
  return entries.flatMap((entry, index) => {
    const parsed = postingSchema.safeParse(entry);
    if (parsed.success) {
      return [parsed.data];
    }
    logger.warn(
      "Workday board %s listed a malformed posting at offset %s; skipping it: %s",
      board.name,
      offset + index,
      z.prettifyError(parsed.error),
    );
    return [];
  });
}

async function collectBoard(
  db: Database,
  fetch: Fetch,
  publish: Publish,
  board: Board,
  { limit, wait, ...retry }: Required<CollectOptions>,
): Promise<void> {
  const scan = scanId(board, limit);
  let inspected = 0;
  let offset = 0;
  let total: number | undefined;
  // Restart at offset 0 each run: the newest postings come first.
  while (inspected < limit) {
    await wait();
    const searchUrl = `${board.apiUrl}/jobs`;
    const response = await send(fetch, retry, searchUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        limit: PAGE_SIZE,
        offset,
        searchText: board.searchText,
        appliedFacets: board.appliedFacets,
      }),
    });
    const result = searchResponseSchema.parse(await readJson(response, searchUrl));
    total ??= result.total;
    const entries = result.jobPostings.slice(0, limit - inspected);
    inspected += entries.length;
    const postings = validPostings(board, entries, offset);
    const events: OfferEvent[] = [];
    for (const posting of postings) {
      if (await seen(db, `${board.name}/${jobId(posting)}`)) {
        continue;
      }
      await wait();
      const detailUrl = `${board.apiUrl}${posting.externalPath}`;
      const detail = await send(fetch, retry, detailUrl);
      if (detail.status === 404 || detail.status === 410) {
        // The job was removed after the list showed it.
        await detail.body?.cancel().catch(() => {});
        logger.warn("Workday job %s is gone; skipping it", jobId(posting));
        continue;
      }
      const job = detailResponseSchema.parse(await readJson(detail, detailUrl)).jobPostingInfo;
      if (job.jobPostingId !== jobId(posting)) {
        throw new UnexpectedResponse("Workday detail identity does not match its posting");
      }
      if (!job.posted) {
        continue;
      }
      events.push(normalize(board, posting.externalPath, job));
    }
    // Publish before recording: an unrecorded offer is published again next run.
    for (const event of events) {
      await publish(event);
    }
    await recordPage(
      db,
      events,
      postings.map((posting) => `${board.name}/${jobId(posting)}`),
      scan,
      offset,
    );
    for (const event of events) {
      logger.info("New Workday offer: %s at %s", event.offer.title, event.offer.organization);
    }
    offset += result.jobPostings.length;
    // Workday serves the first page again past the end, so stop at `total`.
    if (result.jobPostings.length < PAGE_SIZE || offset >= total) {
      break;
    }
  }
  await requireRecentResults(db, scan);
}

/** Errors that fail one board: HTTP, response shape and silent source. */
function isBoardFailure(error: unknown): boolean {
  return (
    error instanceof HttpError ||
    error instanceof UnexpectedResponse ||
    error instanceof ZodError ||
    error instanceof SyntaxError ||
    error instanceof SourceSilent
  );
}

/**
 * Collect every board, then throw CollectionFailed if any of them failed.
 *
 * A board fails alone on HTTP, response-shape or silent-source errors. Broker and database
 * errors affect every board, so they stop the run at once.
 */
export async function collect(
  db: Database,
  fetch: Fetch,
  publish: Publish,
  boards: readonly Board[],
  {
    limit = 40,
    wait = () => setTimeout(1000),
    sleep = (ms) => setTimeout(ms),
    random = Math.random,
  }: CollectOptions = {},
): Promise<void> {
  const failed: string[] = [];
  for (const board of boards) {
    try {
      await collectBoard(db, fetch, publish, board, { limit, wait, sleep, random });
    } catch (error) {
      if (!isBoardFailure(error)) {
        throw error;
      }
      logger.error({ err: error }, "Workday board %s failed", board.name);
      failed.push(board.name);
    }
  }
  if (failed.length > 0) {
    throw new CollectionFailed(`Workday boards failed: ${failed.join(", ")}`);
  }
}
