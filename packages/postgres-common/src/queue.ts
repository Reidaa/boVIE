/**
 * Short claims on a work queue table. Workers call `claim`, do the work outside any
 * transaction, then call `finish` or `retryLater` with the claim.
 *
 * A queue table has the columns of `deliveries` in discord-store: `event_id`, `payload`,
 * `attempts`, `available_at`, `claim_token`, `lease_until` and `completed_at`.
 * Database time governs leases unless the caller passes `now`.
 */
import { randomUUID } from "node:crypto";
import type { Pool, Transaction } from "./index.ts";

export interface Claim<P = unknown> {
  eventId: string;
  token: string;
  payload: P;
  attempts: number;
}

export interface ClaimOptions {
  now?: Date;
  leaseSeconds?: number;
}

/** The database clock, so leases do not depend on the clocks of the workers. */
export async function databaseNow(sql: Pool | Transaction): Promise<Date> {
  const [row] = await sql`SELECT now() AS now`;
  return row?.now as Date;
}

function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

/** Claim the oldest available row for `leaseSeconds`, or return null when none is available. */
export async function claim<P = unknown>(
  pool: Pool,
  table: string,
  { now, leaseSeconds = 120 }: ClaimOptions = {},
): Promise<Claim<P> | null> {
  return pool.begin(async (sql) => {
    const at = now ?? (await databaseNow(sql));
    const [row] = await sql`
      SELECT event_id, payload, attempts FROM ${sql(table)}
      WHERE completed_at IS NULL AND available_at <= ${at} AND (lease_until IS NULL OR lease_until <= ${at})
      ORDER BY available_at, event_id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (row === undefined) {
      return null;
    }
    const token = randomUUID();
    const attempts = (row.attempts as number) + 1;
    await sql`
      UPDATE ${sql(table)} SET claim_token = ${token}, lease_until = ${addSeconds(at, leaseSeconds)}, attempts = ${attempts}
      WHERE event_id = ${row.event_id}`;
    return { eventId: row.event_id as string, token, payload: row.payload as P, attempts };
  }) as Promise<Claim<P> | null>;
}

/** Update the claimed row while the claim still owns it. Returns false when the lease was lost. */
async function updateOwned(
  pool: Pool,
  table: string,
  work: Claim,
  now: Date | undefined,
  changes: (at: Date) => Record<string, Date | null>,
): Promise<boolean> {
  return pool.begin(async (sql) => {
    const at = now ?? (await databaseNow(sql));
    const result = await sql`
      UPDATE ${sql(table)} SET ${sql(changes(at))}
      WHERE event_id = ${work.eventId} AND claim_token = ${work.token} AND completed_at IS NULL AND lease_until > ${at}`;
    return result.count === 1;
  }) as Promise<boolean>;
}

/** Mark the claimed row completed. Returns false when another worker owns it now. */
export function finish(pool: Pool, table: string, work: Claim, { now }: { now?: Date } = {}): Promise<boolean> {
  return updateOwned(pool, table, work, now, (at) => ({ completed_at: at, claim_token: null, lease_until: null }));
}

/**
 * Release the claim and make the row available again after `delaySeconds`. The default
 * delay doubles with each attempt, from 10 s up to one hour.
 */
export function retryLater(
  pool: Pool,
  table: string,
  work: Claim,
  { now, delaySeconds }: { now?: Date; delaySeconds?: number } = {},
): Promise<boolean> {
  const delay = delaySeconds ?? Math.min(3600, 5 * 2 ** Math.min(work.attempts, 10));
  return updateOwned(pool, table, work, now, (at) => ({
    available_at: addSeconds(at, delay),
    claim_token: null,
    lease_until: null,
  }));
}
