/** Board parsing, normalization and collection with the collector store replaced by stubs. */
import { createHash } from "node:crypto";
import { logger } from "@bovie/cli-common";
import type { Page, Publish } from "@bovie/collector-store";
import { publishPage } from "@bovie/collector-store";
import { placesText } from "@bovie/offer-events";
import type { Database } from "@bovie/postgres-common";
import { afterEach, expect, test, vi } from "vitest";
import { ZodError } from "zod";
import { jobDetailSchema } from "../src/api.ts";
import { CollectionFailed, collect, loadBoards, normalize, scanId } from "../src/workday.ts";
import { API, board, detail, fakeFetch, noWait, pages, posting, run, type SentRequest } from "./fixtures.ts";

// Collection tests replace the store: no offer is known, and a page is published but not recorded.
vi.mock("@bovie/collector-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bovie/collector-store")>()),
  seen: vi.fn(async () => false),
  publishPage: vi.fn(async (_db: Database, publish: Publish, { events }: Page) => {
    for (const event of events) {
      await publish(event);
    }
  }),
  requireRecentResults: vi.fn(async () => {}),
}));

const db = {} as Database;

afterEach(() => {
  vi.clearAllMocks();
});

test("board reads tenant, host and site from its public URL", () => {
  const example = board();
  expect(example.apiUrl).toBe(`https://example.wd3.myworkdayjobs.com${API}`);
  expect(example.tenant).toBe("example");
  expect(example.site).toBe("Careers");
  expect(() => board({ url: "https://example.com/Careers" })).toThrow(ZodError);
  expect(() => board({ url: "https://example.wd3.myworkdayjobs.com/" })).toThrow(ZodError);
});

test.each(["", "  ", "[]"])("boards are required (%j)", (text) => {
  expect(() => loadBoards(text)).toThrow(/WORKDAY_BOARDS/);
});

test("detail normalization", () => {
  const job = jobDetailSchema.parse(detail("Data-Engineer_R1").jobPostingInfo);
  const event = normalize(board(), "/job/Paris/Data-Engineer_R1", job);
  expect(event.source).toBe("workday");
  expect(event.source_offer_id).toBe("example/Careers/Data-Engineer_R1");
  expect(event.offer.title).toBe("Data Engineer");
  expect(event.offer.organization).toBe("Example");
  expect(event.offer.locations[0].country).toBe("FR");
  expect(event.offer.locations[0].city).toBe("Paris");
  expect(event.offer.url).toBe("https://example.wd3.myworkdayjobs.com/Careers/job/Paris/Data-Engineer_R1");
  expect(Object.fromEntries(event.offer.fields.map((field) => [field.name, field.value]))).toEqual({
    Entreprise: "Example",
    Lieu: "Paris, France · Lyon, France",
    "Publié le": "2026-10-27",
    Contrat: "Full time",
    "Date limite": "2026-11-05",
    Référence: "R1",
  });
});

test("detail normalization without optional fields", () => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  try {
    const job = jobDetailSchema.parse({ title: "Engineer", jobPostingId: "Engineer_R2", posted: true });
    const event = normalize(board(), "/job/x/Engineer_R2", job);
    expect([event.offer.locations[0].country, event.offer.locations[0].city]).toEqual(["", ""]);
    expect(event.offer.fields.map((field) => field.name)).toEqual(["Entreprise", "Lieu"]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("unknown country"),
      "example/Careers",
      "Engineer_R2",
      null,
      null,
    );
  } finally {
    warn.mockRestore();
  }
});

test.each(["N/A", "XX"])("a job with country code %j warns and has an unknown country", (code) => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  try {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R5").jobPostingInfo,
      jobRequisitionLocation: { country: { alpha2Code: code } },
    });
    const offer = normalize(board(), "/job/x/Engineer_R5", job).offer;
    expect(offer.locations[0].country).toBe("");
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("unknown country"),
      "example/Careers",
      "Engineer_R5",
      code,
      "Paris",
    );
  } finally {
    warn.mockRestore();
  }
});

test("an additional location that may be a US state or a country warns and has an unknown country", () => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  try {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R9").jobPostingInfo,
      additionalLocations: ["Nashville, TN", "Spain, Remote", "Atlanta, Georgia"],
    });
    const offer = normalize(board(), "/job/x/Engineer_R9", job).offer;
    expect(offer.locations).toEqual([
      { country: "FR", city: "Paris" },
      { country: "", city: "Nashville" },
      { country: "ES", city: "" },
      { country: "", city: "Atlanta" },
    ]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("unknown country"), "example/Careers", "Engineer_R9", [
      "Nashville, TN",
      "Atlanta, Georgia",
    ]);
  } finally {
    warn.mockRestore();
  }
});

test("a job without a valid alpha2Code falls back to the country named in its primary location", () => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  try {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R8").jobPostingInfo,
      location: "France, Remote",
      additionalLocations: ["Spain, Remote"],
      jobRequisitionLocation: { country: { alpha2Code: "N/A" } },
    });
    const offer = normalize(board(), "/job/x/Engineer_R8", job).offer;
    expect(offer.locations[0].country).toBe("FR");
    expect(offer.locations[0].city).toBe("");
    expect(offer.locations).toEqual([
      { country: "FR", city: "" },
      { country: "ES", city: "" },
    ]);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

test.each([
  ["US, CA, Santa Clara", "US", "Santa Clara"],
  ["US, CA, SANTA CLARA", "US", "Santa Clara"],
  ["Israel, Yokneam", "IL", "Yokneam"],
  ["Seattle, WA", "US", "Seattle"],
  ["US, Remote", "US", ""],
  ["Remote", "US", ""],
  ["Czech Republic, Prague", "CZ", "Prague"],
  ["London, UK", "GB", "London"],
  ["The Netherlands, Amsterdam", "NL", "Amsterdam"],
  ["Hong Kong", "HK", "Hong Kong"],
  ["Singapore", "SG", "Singapore"],
  ["SG, SINGAPORE", "SG", "Singapore"],
  ["Luxembourg, Luxembourg", "LU", "Luxembourg"],
  ["Panama, Panama", "PA", "Panama"],
  ["Mill Bay - Squl’ew'", "CA", "Mill Bay - Squl’ew'"],
  ["München", "DE", "München"],
  ["NYC", "US", "NYC"],
])("the city of location %j drops its country and region", (location, country, city) => {
  const job = jobDetailSchema.parse({
    ...detail("Engineer_R3").jobPostingInfo,
    location,
    jobRequisitionLocation: { country: { alpha2Code: country } },
  });
  expect(normalize(board(), "/job/x/Engineer_R3", job).offer.locations[0].city).toBe(city);
});

test.each([
  {
    location: "France, Remote",
    additional: ["Spain, Remote"],
    country: "FR",
    locations: [
      { country: "FR", city: "" },
      { country: "ES", city: "" },
    ],
  },
  {
    // A location without a country name is in the primary location's country.
    location: "Atlanta, GA",
    additional: ["Nashville, TN"],
    country: "US",
    locations: [
      { country: "US", city: "Atlanta" },
      { country: "US", city: "Nashville" },
    ],
  },
  {
    location: "US, CA, Santa Clara",
    additional: ["US, MA, Westford", "Israel, Tel Aviv"],
    country: "US",
    locations: [
      { country: "US", city: "Santa Clara" },
      { country: "US", city: "Westford" },
      { country: "IL", city: "Tel Aviv" },
    ],
  },

  {
    // Two remote locations in one country are one place.
    location: "US, CA, Remote",
    additional: ["US, WA, Remote"],
    country: "US",
    locations: [{ country: "US", city: "" }],
  },
  {
    // Boards write some countries in other ways than their ISO name.
    location: "France, Paris",
    additional: [
      "UK, London",
      "USA, Remote",
      "Czech Republic, Prague",
      "Turkey, Istanbul",
      "Korea, Seoul",
      "The Netherlands, Amsterdam",
      "Hong Kong",
    ],
    country: "FR",
    locations: [
      { country: "FR", city: "Paris" },
      { country: "GB", city: "London" },
      { country: "US", city: "" },
      { country: "CZ", city: "Prague" },
      { country: "TR", city: "Istanbul" },
      { country: "KR", city: "Seoul" },
      { country: "NL", city: "Amsterdam" },
      { country: "HK", city: "Hong Kong" },
    ],
  },
  {
    // This board starts a location with its state, so "CA", "IN" and "DE" are states.
    location: "CA, Santa Clara",
    additional: ["CA, San Jose", "IN, Indianapolis", "DE, Wilmington", "FR, Paris"],
    country: "US",
    locations: [
      { country: "US", city: "Santa Clara" },
      { country: "US", city: "San Jose" },
      { country: "US", city: "Indianapolis" },
      { country: "US", city: "Wilmington" },
      { country: "FR", city: "Paris" },
    ],
  },
  {
    // This board starts a location with its country, so "CA" and "DE" are countries.
    location: "US, CA, Santa Clara",
    additional: ["CA, Toronto", "DE, Berlin"],
    country: "US",
    locations: [
      { country: "US", city: "Santa Clara" },
      { country: "CA", city: "Toronto" },
      { country: "DE", city: "Berlin" },
    ],
  },
  {
    // A town with a country's name, next to its US state, is in the US.
    location: "Boston, MA",
    additional: ["Lebanon, NH", "Mexico, Missouri"],
    country: "US",
    locations: [
      { country: "US", city: "Boston" },
      { country: "US", city: "Lebanon" },
      { country: "US", city: "Mexico" },
    ],
  },
])(
  "a job in $location and $additional has its own country for each place",
  ({ location, additional, country, locations }) => {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R4").jobPostingInfo,
      location,
      additionalLocations: additional,
      jobRequisitionLocation: { country: { alpha2Code: country } },
    });
    const offer = normalize(board(), "/job/x/Engineer_R4", job).offer;
    expect(offer.locations).toEqual(locations);
    expect(offer.fields.find((field) => field.name === "Lieu")?.value).toBe(placesText(locations));
  },
);

test.each([["US, Georgia, Atlanta"], ["Atlanta, Georgia"]])(
  "a US job's additional location %j is in the US state of Georgia",
  (additional) => {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R6").jobPostingInfo,
      location: "Atlanta, GA",
      additionalLocations: [additional],
      jobRequisitionLocation: { country: { alpha2Code: "US" } },
    });
    const offer = normalize(board(), "/job/x/Engineer_R6", job).offer;
    expect(offer.locations).toEqual([{ country: "US", city: "Atlanta" }]);
  },
);

test.each([
  ["New York, New York", "New York"],
  ["Washington", "Washington"],
  ["US, California, Remote", ""],
  ["US, CA, Remote", ""],
])("the US location %j has a state's name as its city only when the name comes first", (location, city) => {
  const job = jobDetailSchema.parse({
    ...detail("Engineer_R7").jobPostingInfo,
    location,
    jobRequisitionLocation: { country: { alpha2Code: "US" } },
  });
  expect(normalize(board(), "/job/x/Engineer_R7", job).offer.locations[0].city).toBe(city);
});

test.each([
  // A country at the last position wins over a country name in the city position.
  ["São Paulo, Brazil", "BR", "Salvador, Brazil", { country: "BR", city: "Salvador" }],
  ["Paris, France", "FR", "Atlanta, Georgia, United States", { country: "US", city: "Atlanta" }],
  ["Paris, France", "FR", "Lebanon, NH, United States", { country: "US", city: "Lebanon" }],
  // "Georgia" names a US state or a country: off a US job, nothing tells which.
  ["Paris, France", "FR", "Atlanta, Georgia", { country: "", city: "Atlanta" }],
  // A country name at the first position wins over a US state code in the middle.
  ["Atlanta, GA", "US", "Australia, WA, Perth", { country: "AU", city: "Perth" }],
  ["Atlanta, GA", "US", "India, TN, Chennai", { country: "IN", city: "Chennai" }],
  ["Atlanta, GA", "US", "Italy, MI, Milan", { country: "IT", city: "Milan" }],
  // A trailing country code names the country.
  ["Paris, FR", "FR", "Madrid, ES", { country: "ES", city: "Madrid" }],
  ["Paris, FR", "FR", "Remote, ES", { country: "ES", city: "" }],
])("a job in %j (%s) reads the additional location %j by position", (location, code, additional, place) => {
  const job = jobDetailSchema.parse({
    ...detail("Engineer_R9").jobPostingInfo,
    location,
    additionalLocations: [additional],
    jobRequisitionLocation: { country: { alpha2Code: code } },
  });
  expect(normalize(board(), "/job/x/Engineer_R9", job).offer.locations[1]).toEqual(place);
});

test.each([
  ["CA, Santa Clara", ""],
  ["DE, Wilmington", ""],
  ["GA, Atlanta", ""],
  ["Atlanta, Georgia", ""],
  ["Lebanon, NH", ""],
  ["US, CA, Santa Clara", "US"],
  ["Madrid, ES", "ES"],
])("a job without an alpha2Code in %j has the country %j", (location, country) => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  try {
    const job = jobDetailSchema.parse({
      ...detail("Engineer_R10").jobPostingInfo,
      location,
      jobRequisitionLocation: { country: { alpha2Code: "N/A" } },
    });
    expect(normalize(board(), "/job/x/Engineer_R10", job).offer.locations[0].country).toBe(country);
    expect(warn).toHaveBeenCalledTimes(country ? 0 : 1);
  } finally {
    warn.mockRestore();
  }
});

test("pagination stops at limit and total", async () => {
  const offsets: number[] = [];
  const full = Array.from({ length: 20 }, (_, i) => posting(`job-${i}`));
  const serve = pages([full, full, full], { total: 40 });
  const handler = (request: SentRequest) => {
    if (request.method === "POST") {
      offsets.push(request.body.offset);
    }
    return serve(request);
  };
  // Workday returns page 1 again past the end, so `total` must stop the scan.
  await run(db, handler, [board()], { limit: 100 });
  expect(offsets).toEqual([0, 20]);
  offsets.length = 0;
  expect(await run(db, handler, [board()], { limit: 25 })).toHaveLength(25);
  expect(offsets).toEqual([0, 20]);
});

test("filters are sent in the search body", async () => {
  const bodies: Record<string, unknown>[] = [];
  const serve = pages([[posting("job")]]);
  const handler = (request: SentRequest) => {
    if (request.method === "POST") {
      bodies.push(request.body);
    }
    return serve(request);
  };
  const facets = { locationCountry: ["54c5b6971ffb4bf0b116fe7651ec789a"] };
  const filtered = board({ searchText: "data", appliedFacets: facets });
  await run(db, handler, [filtered]);
  expect(bodies[0]?.searchText).toBe("data");
  expect(bodies[0]?.appliedFacets).toEqual(facets);
});

test("a failed board does not stop the others", async () => {
  const serve = pages([[posting("job")]]);
  const handler = (request: SentRequest) =>
    request.url.hostname.startsWith("broken.") ? new Response(null, { status: 422 }) : serve(request);
  const broken = board({ url: "https://broken.wd1.myworkdayjobs.com/Careers" });
  const published: string[] = [];
  const collection = collect(
    db,
    fakeFetch(handler),
    async (event) => void published.push(event.source_offer_id),
    [broken, board()],
    { wait: noWait },
  );
  await expect(collection).rejects.toThrow(CollectionFailed);
  await expect(collection).rejects.toThrow("broken/Careers");
  expect(published).toEqual(["example/Careers/job"]);
});

test("a rate-limited request is retried after Retry-After", async () => {
  const serve = pages([[posting("job")]]);
  let limited = 1;
  const handler = (request: SentRequest) =>
    request.method === "GET" && limited-- > 0
      ? new Response(null, { status: 429, headers: { "Retry-After": "7" } })
      : serve(request);
  const sleeps: number[] = [];
  const published = await run(db, handler, [board()], { sleep: async (ms) => void sleeps.push(ms) });
  expect(published.map((event) => event.source_offer_id)).toEqual(["example/Careers/job"]);
  expect(sleeps).toEqual([7000]);
});

test("a Retry-After delay is capped at one minute", async () => {
  const serve = pages([[posting("job")]]);
  let limited = 1;
  const handler = (request: SentRequest) =>
    limited-- > 0 ? new Response(null, { status: 429, headers: { "Retry-After": "3600" } }) : serve(request);
  const sleeps: number[] = [];
  await run(db, handler, [board()], { sleep: async (ms) => void sleeps.push(ms) });
  expect(sleeps).toEqual([60_000]);
});

test("an unavailable board is retried with jittered backoff, then fails", async () => {
  let attempts = 0;
  const handler = () => {
    attempts++;
    return new Response(null, { status: 503 });
  };
  const sleeps: number[] = [];
  const collection = run(db, handler, [board()], {
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
  });
  await expect(collection).rejects.toThrow(CollectionFailed);
  expect(attempts).toBe(4);
  // Half of the 2 s, 4 s and 8 s backoff limits.
  expect(sleeps).toEqual([1000, 2000, 4000]);
});

test("removed and unposted jobs are skipped", async () => {
  const serve = pages([[posting("gone"), posting("draft"), posting("open")]]);
  const handler = (request: SentRequest) => {
    if (request.url.pathname.endsWith("/gone")) {
      return Response.json({ errorCode: "S21" }, { status: 404 });
    }
    if (request.url.pathname.endsWith("/draft")) {
      return Response.json(detail("draft", { posted: false }));
    }
    return serve(request);
  };
  const published = await run(db, handler, [board()]);
  expect(published.map((event) => event.source_offer_id)).toEqual(["example/Careers/open"]);
});

test("malformed postings are skipped with a warning", async () => {
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  // Workday once listed a posting without title and externalPath; a path must stay under /job/.
  const malformed = [{ postedOn: "Posted Today" }, { ...posting("x"), externalPath: "/job/../../admin" }];
  const requests: SentRequest[] = [];
  const serve = pages([[posting("first"), ...malformed, posting("last")]]);
  const published = await run(db, (request) => (requests.push(request), serve(request)), [board()]);
  expect(published.map((event) => event.source_offer_id)).toEqual(["example/Careers/first", "example/Careers/last"]);
  expect(requests.filter((request) => request.method === "GET").map((request) => request.url.pathname)).toEqual([
    `${API}/job/Paris/first`,
    `${API}/job/Paris/last`,
  ]);
  expect(vi.mocked(publishPage).mock.calls[0]?.[2].observed).toEqual(["example/Careers/first", "example/Careers/last"]);
  expect(warn).toHaveBeenCalledTimes(2);
});

test("detail identity must match the posting", async () => {
  const serve = pages([[posting("listed")]]);
  const handler = (request: SentRequest) =>
    request.method === "GET" ? Response.json(detail("other")) : serve(request);
  await expect(run(db, handler, [board()])).rejects.toThrow(CollectionFailed);
});

test("a broker failure stops the run", async () => {
  const hosts: string[] = [];
  const serve = pages([[posting("job")]]);
  const handler = (request: SentRequest) => {
    hosts.push(request.url.hostname);
    return serve(request);
  };
  const publish = async () => {
    throw new Error("broker down");
  };
  const second = board({ url: "https://second.wd1.myworkdayjobs.com/Careers" });
  await expect(collect(db, fakeFetch(handler), publish, [board(), second], { wait: noWait })).rejects.toThrow(
    "broker down",
  );
  expect(hosts).not.toContain("second.wd1.myworkdayjobs.com");
});

test("each request waits first and asks for JSON", async () => {
  const events: string[] = [];
  const handler = pages([[posting("job")]]);
  const wait = async () => void events.push("wait");
  await collect(
    db,
    fakeFetch((request) => {
      events.push(`${request.method} ${request.headers.get("accept")}`);
      return handler(request);
    }),
    async () => {},
    [board()],
    { wait },
  );
  expect(events).toEqual(["wait", "POST application/json", "wait", "GET application/json"]);
});

test("board configuration accepts only camelCase keys", () => {
  expect(() => board({ search_text: "data" })).toThrow(ZodError);
  expect(() => board({ applied_facets: {} })).toThrow(ZodError);
});

test("the scan ID hashes the board's API URL, filters and limit", () => {
  const filtered = board({ searchText: "données", appliedFacets: { z: ["1"], a: ["é"] } });
  const key = JSON.stringify([filtered.apiUrl, "données", { z: ["1"], a: ["é"] }, 40]);
  expect(scanId(filtered, 40)).toBe(createHash("sha256").update(key).digest("hex"));
});
