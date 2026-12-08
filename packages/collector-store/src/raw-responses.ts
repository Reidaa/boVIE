/**
 * Raw response recording, for debugging. A collector calls `startRecording` once per run and
 * sends every HTTP request through the `fetch` it returns. Each response body is stored in
 * `raw_responses` before the collector reads or validates it, so a response that fails
 * validation is still on record. The body is text, not jsonb, so malformed JSON is kept too.
 *
 * Example: the Workday search pages of the last run. A body that is not JSON (an HTML page, an
 * empty redirect) is shown as text, since casting it to jsonb would fail the whole query.
 *   SELECT fetched_at, status, CASE WHEN body IS JSON THEN jsonb_pretty(body::jsonb) ELSE body END
 *   FROM raw_responses
 *   WHERE run_id = (SELECT run_id FROM raw_responses ORDER BY id DESC LIMIT 1) AND method = 'POST';
 */
import { randomUUID } from "node:crypto";
import type { Database } from "@bovie/postgres-common";
import { lt } from "drizzle-orm";
import { rawResponses } from "./schema.ts";

export const RAW_RESPONSE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Delete responses older than RAW_RESPONSE_RETENTION_MS, then return a `fetch` that stores each
 * response under a new run ID. A body that cannot be read is stored as null.
 */
export async function startRecording(db: Database, fetch: typeof globalThis.fetch): Promise<typeof globalThis.fetch> {
  await db.delete(rawResponses).where(lt(rawResponses.fetchedAt, new Date(Date.now() - RAW_RESPONSE_RETENTION_MS)));
  const runId = randomUUID();
  return async (input, init) => {
    const response = await fetch(input, init);
    const request = input instanceof Request ? input : undefined;
    const body = await response
      .clone()
      .text()
      .catch(() => null);
    await db.insert(rawResponses).values({
      runId,
      fetchedAt: new Date(),
      method: init?.method ?? request?.method ?? "GET",
      url: request?.url ?? String(input),
      requestBody: typeof init?.body === "string" ? init.body : null,
      status: response.status,
      // PostgreSQL text cannot hold NUL.
      body: body?.replaceAll("\u0000", "\uFFFD") ?? null,
    });
    return response;
  };
}
