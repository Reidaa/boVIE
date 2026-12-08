/** Synthetic Workday boards and responses, shaped like docs/workday-api.md, for the tests. */

import type { OfferEvent } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { type Board, boardSchema } from "../src/api.ts";
import { type CollectOptions, collect, type Fetch } from "../src/workday.ts";

export const API = "/wday/cxs/example/Careers";

export function board(overrides: Record<string, unknown> = {}): Board {
  return boardSchema.parse({
    url: "https://example.wd3.myworkdayjobs.com/en-US/Careers",
    company: "Example",
    ...overrides,
  });
}

export function posting(identity: string) {
  return {
    title: "Engineer",
    externalPath: `/job/Paris/${identity}`,
    locationsText: "Paris",
    postedOn: "Posted Today",
  };
}

export function detail(identity: string, info: Record<string, unknown> = {}) {
  return {
    jobPostingInfo: {
      id: "0123456789abcdef",
      title: " Data Engineer ",
      location: "Paris",
      additionalLocations: ["Lyon"],
      startDate: "2026-10-27",
      endDate: "2026-11-05",
      timeType: "Full time",
      jobReqId: "R1",
      jobPostingId: identity,
      posted: true,
      jobRequisitionLocation: {
        descriptor: "Paris",
        country: { descriptor: "France", alpha2Code: "FR" },
      },
      ...info,
    },
    hiringOrganization: { name: "(1675) Internal entity", url: "" },
  };
}

/** One request that the collector sent, with its JSON body parsed. */
export interface SentRequest {
  method: string;
  url: URL;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: the tests read arbitrary JSON bodies.
  body: any;
}

export type Handler = (request: SentRequest) => Response | Promise<Response>;

/** A fetch that answers every request with `handler` and never uses the network. */
export function fakeFetch(handler: Handler): Fetch {
  return async (input, init = {}) =>
    handler({
      method: init.method ?? "GET",
      url: new URL(input),
      headers: new Headers(init.headers),
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });
}

/** Serve the given postings pages by offset, like Workday's 20-job pages. */
export function pages(pageList: unknown[][], { total }: { total?: number } = {}): Handler {
  const size = pageList[0]?.length ?? 0;
  return (request) => {
    if (request.method === "POST") {
      const offset: number = request.body.offset;
      const index = size ? Math.floor(offset / size) : 0;
      const page = index < pageList.length ? pageList[index] : pageList[0];
      const count = total ?? pageList.reduce((sum, list) => sum + list.length, 0);
      return Response.json({ total: offset === 0 ? count : 0, jobPostings: page });
    }
    return Response.json(detail(request.url.pathname.split("/").at(-1)!));
  };
}

export const noWait = async () => {};

/** Collect `boards` with `handler` as the source, without waiting or sleeping, and return what was published. */
export async function run(
  db: Database,
  handler: Handler,
  boards: Board[],
  options: Partial<CollectOptions> = {},
): Promise<OfferEvent[]> {
  const published: OfferEvent[] = [];
  await collect(db, fakeFetch(handler), async (event) => void published.push(event), boards, {
    wait: noWait,
    sleep: noWait,
    ...options,
  });
  return published;
}
