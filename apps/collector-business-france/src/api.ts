/**
 * The Business France offers API. The collector creates one `BusinessFranceApi` per run and
 * calls `searchIds` for each page, then `getFromId` for each new offer.
 *
 * The API wants the key that its public offers page publishes. The site can rotate that key
 * while a run pages through results, so a 401 response makes the client read it again.
 */
import { logger } from "@bovie/cli-common";
import { z } from "zod";
import { type Job, parseJob } from "./job.ts";
import type { SearchParameters } from "./search.ts";

export const API_URL = "https://api-mon-vie-via.businessfrance.fr/api/Offers";
export const PUBLIC_OFFERS_URL = "https://mon-vie-via.businessfrance.fr/offres";
const TIMEOUT_MS = 10_000;

/** A failed HTTP exchange: a transport failure or an unsuccessful status. */
export class HttpError extends Error {
  override name = "HttpError";
}

/** The request did not get a response: a network failure or the timeout. */
export class HttpRequestError extends HttpError {
  override name = "HttpRequestError";
}

/** The response status is not 2xx. */
export class HttpStatusError extends HttpError {
  override name = "HttpStatusError";
  readonly status: number;

  constructor(response: Response) {
    const kind =
      response.status < 200
        ? "Informational response"
        : response.status < 400
          ? "Redirect response"
          : response.status < 500
            ? "Client error"
            : "Server error";
    super(`${kind} '${`${response.status} ${response.statusText}`.trim()}' for url '${response.url}'`);
    this.status = response.status;
  }
}

/** Business France answered with a well-formed response that does not fit the request. */
export class UnexpectedResponse extends Error {
  override name = "UnexpectedResponse";
}

/** Throw HttpStatusError unless the status is 2xx. */
export function raiseForStatus(response: Response): Response {
  if (!response.ok) {
    throw new HttpStatusError(response);
  }
  return response;
}

const searchResponse = z.object({
  result: z.array(
    z.object({
      id: z.union([
        z.number().transform(Math.trunc),
        z
          .string()
          .regex(/^\s*[+-]?\d+\s*$/)
          .transform(Number),
      ]),
    }),
  ),
});

export interface BusinessFranceApiOptions {
  /** The HTTP client. Tests pass a stub. */
  fetch?: typeof fetch;
  /** The first key to send (BUSINESS_FRANCE_API_KEY). Without it, the client reads the public key. */
  apiKey?: string | undefined;
}

export class BusinessFranceApi {
  readonly #fetch: typeof fetch;
  #apiKey: string | undefined;

  constructor({ fetch = globalThis.fetch, apiKey }: BusinessFranceApiOptions = {}) {
    this.#fetch = fetch;
    this.#apiKey = apiKey || undefined;
  }

  /** Send one request. A redirect is returned as the response, not followed. */
  async #send(method: string, url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await this.#fetch(url, { ...init, method, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new HttpRequestError(`${method} ${url} failed`, { cause: error });
    }
  }

  /** Read the key that the public offers page sends to the API. */
  async publicApiKey(): Promise<string> {
    const response = raiseForStatus(await this.#send("GET", PUBLIC_OFFERS_URL));
    const match = /API_KEY:"((?:[^"\\]|\\.)*)"/.exec(await response.text());
    if (match === null) {
      throw new Error("Business France site no longer publishes an API key");
    }
    return JSON.parse(`"${match[1]}"`) as string;
  }

  /**
   * Send a request to `path` under API_URL with the current key. After a 401, read the key
   * from the site and retry once. The caller checks the status of the returned response.
   */
  async request(method: string, path: string, { json }: { json?: unknown } = {}): Promise<Response> {
    this.#apiKey ??= await this.publicApiKey();
    const init = (key: string): RequestInit => ({
      headers: { "X-API-KEY": key, ...(json === undefined ? {} : { "Content-Type": "application/json" }) },
      body: json === undefined ? null : JSON.stringify(json),
    });
    let response = await this.#send(method, API_URL + path, init(this.#apiKey));
    if (response.status === 401) {
      await response.body?.cancel();
      logger.info("Refreshing the Business France API key");
      this.#apiKey = await this.publicApiKey();
      response = await this.#send(method, API_URL + path, init(this.#apiKey));
    }
    return response;
  }

  /**
   * The offer, or null when it was removed after the search listed it. Throws HttpError, and
   * UnexpectedResponse for the details of another offer: the collector would publish that offer
   * in place of this one, and `publishPage` would refuse it when its page did not list it.
   */
  async getFromId(offerId: number): Promise<Job | null> {
    const response = await this.request("GET", `/details/${offerId}`);
    if (response.status === 404 || response.status === 410) {
      logger.warn("Business France offer %s is gone; skipping it", offerId);
      return null;
    }
    const job = parseJob(await raiseForStatus(response).json());
    if (job.id !== offerId) {
      throw new UnexpectedResponse("Business France details identity does not match its offer");
    }
    return job;
  }

  /** The IDs of one page of search results. Throws HttpError. */
  async searchIds(params: SearchParameters): Promise<number[]> {
    logger.debug("Searching offers with parameters: %j", params);
    const response = raiseForStatus(await this.request("POST", "/search", { json: params }));
    return searchResponse.parse(await response.json()).result.map((result) => result.id);
  }
}
