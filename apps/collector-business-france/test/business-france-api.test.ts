import { expect, test } from "vitest";
import { BusinessFranceApi, HttpStatusError, PUBLIC_OFFERS_URL } from "../src/api.ts";
import { searchParameters } from "../src/search.ts";

type Handler = (request: Request) => Response | Promise<Response>;

/** A Business France API whose HTTP requests `handler` answers. */
function api(handler: Handler, apiKey?: string): BusinessFranceApi {
  const fetch: typeof globalThis.fetch = async (input, init) => handler(new Request(input, init));
  return new BusinessFranceApi({ fetch, apiKey });
}

/** Serve the public offers page, publishing each key in turn. */
function publicSite(...keys: string[]): Handler {
  const published = keys[Symbol.iterator]();
  return () => new Response(`<script>config:{API_KEY:"${published.next().value}"}</script>`);
}

test("search uses the public site key and the API field names", async () => {
  const page = publicSite("public\\/key");
  const client = api(async (request) => {
    if (request.url === PUBLIC_OFFERS_URL) {
      return page(request);
    }
    expect(new URL(request.url).pathname.endsWith("/search")).toBe(true);
    expect(request.headers.get("X-API-KEY")).toBe("public/key");
    const body = (await request.json()) as Record<string, unknown>;
    expect(body.geographicZones).toEqual(["5"]);
    expect(body).not.toHaveProperty("gerographicZones");
    return Response.json({ result: [{ id: 42 }] });
  });
  expect(await client.searchIds(searchParameters({ geographicZones: ["5"] }))).toEqual([42]);
});

test("a rotated key is fetched again and the request retried", async () => {
  const page = publicSite("old", "new");
  const sent: [string | null, Record<string, unknown>][] = [];
  const client = api(async (request) => {
    if (request.url === PUBLIC_OFFERS_URL) {
      return page(request);
    }
    const key = request.headers.get("X-API-KEY");
    sent.push([key, (await request.json()) as Record<string, unknown>]);
    if (key === "old") {
      return new Response(null, { status: 401 });
    }
    return Response.json({ result: [{ id: 7 }] });
  });
  expect(await client.searchIds(searchParameters({ limit: 3 }))).toEqual([7]);
  expect(sent.map(([key]) => key)).toEqual(["old", "new"]);
  // The retry sends the same search, not an empty body.
  expect(sent[0]![1]).toEqual(sent[1]![1]);
  expect(sent[1]![1].limit).toBe(3);
});

test("a configured key is used without reading the site", async () => {
  const client = api((request) => {
    expect(request.url).not.toBe(PUBLIC_OFFERS_URL);
    expect(request.headers.get("X-API-KEY")).toBe("configured");
    return Response.json({ id: 1 });
  }, "configured");
  expect(await (await client.request("GET", "/details/1")).json()).toEqual({ id: 1 });
});

test("a stale configured key is replaced once per run", async () => {
  const page = publicSite("public");
  const sent: (string | null)[] = [];
  const client = api((request) => {
    if (request.url === PUBLIC_OFFERS_URL) {
      return page(request);
    }
    sent.push(request.headers.get("X-API-KEY"));
    if (request.headers.get("X-API-KEY") === "stale") {
      return new Response(null, { status: 401 });
    }
    return Response.json({ id: 1 });
  }, "stale");
  await client.request("GET", "/details/1");
  await client.request("GET", "/details/2");
  expect(sent).toEqual(["stale", "public", "public"]);
});

test("a second unauthorized response fails the run", async () => {
  const page = publicSite("old", "still-wrong");
  const client = api((request) =>
    request.url === PUBLIC_OFFERS_URL ? page(request) : new Response(null, { status: 401 }),
  );
  await expect(client.searchIds(searchParameters())).rejects.toThrow(HttpStatusError);
});

test.each([404, 410])("an offer removed before its details are read is null (%i)", async (status) => {
  const client = api(() => new Response(null, { status }), "key");
  expect(await client.getFromId(9)).toBeNull();
});

test("other detail failures fail the run", async () => {
  const client = api(() => new Response(null, { status: 503 }), "key");
  await expect(client.getFromId(9)).rejects.toThrow(HttpStatusError);
});
