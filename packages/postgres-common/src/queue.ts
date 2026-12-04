/**
 * Short claims on a work queue table. Workers call `claim`, do the work outside any
 * transaction, then call `finish` or `retryLater` with the claim.
 *
 * A queue table is declared with `queueTable` from `./queue-table.ts`, e.g. `deliveries` in
 * discord-store. Database time governs leases unless the caller passes `now`.
 */
import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "./index.ts";
import type { QueueTable } from "./queue-table.ts";

export { type QueueTable, queueTable } from "./queue-table.ts";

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
export async function databaseNow(db: Database | Transaction): Promise<Date> {
  // Epoch milliseconds: Drizzle reads timestamps from raw queries as text.
  const [row] = await db.execute(sql`SELECT (extract(epoch FROM now()) * 1000)::float8 AS ms`);
  return new Date(row?.ms as number);
}

function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

/** Claim the oldest available row for `leaseSeconds`, or return null when none is available. */
export async function claim<P = unknown>(
  db: Database,
  table: QueueTable,
  { now, leaseSeconds = 120 }: ClaimOptions = {},
): Promise<Claim<P> | null> {
  return db.transaction(async (tx) => {
    const at = now ?? (await databaseNow(tx));
    const [row] = await tx
      .select({ eventId: table.eventId, payload: table.payload, attempts: table.attempts })
      .from(table)
      .where(
        and(
          isNull(table.completedAt),
          lte(table.availableAt, at),
          or(isNull(table.leaseUntil), lte(table.leaseUntil, at)),
        ),
      )
      .orderBy(table.availableAt, table.eventId)
      .limit(1)
      .for("update", { skipLocked: true });
    if (row === undefined) {
      return null;
    }
    const token = randomUUID();
    const attempts = row.attempts + 1;
    await tx
      .update(table)
      .set({ claimToken: token, leaseUntil: addSeconds(at, leaseSeconds), attempts })
      .where(eq(table.eventId, row.eventId));
    return { eventId: row.eventId, token, payload: row.payload as P, attempts };
  });
}

/** Update the claimed row while the claim still owns it. Returns false when the lease was lost. */
async function updateOwned(
  db: Database,
  table: QueueTable,
  work: Claim,
  now: Date | undefined,
  changes: (at: Date) => Partial<QueueTable["$inferInsert"]>,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const at = now ?? (await databaseNow(tx));
    const updated = await tx
      .update(table)
      .set(changes(at))
      .where(
        and(
          eq(table.eventId, work.eventId),
          eq(table.claimToken, work.token),
          isNull(table.completedAt),
          gt(table.leaseUntil, at),
        ),
      )
      .returning({ eventId: table.eventId });
    return updated.length === 1;
  });
}

/** Mark the claimed row completed. Returns false when another worker owns it now. */
export function finish(db: Database, table: QueueTable, work: Claim, { now }: { now?: Date } = {}): Promise<boolean> {
  return updateOwned(db, table, work, now, (at) => ({ completedAt: at, claimToken: null, leaseUntil: null }));
}

/**
 * Release the claim and make the row available again after `delaySeconds`. The default
 * delay doubles with each attempt, from 10 s up to one hour.
 */
export function retryLater(
  db: Database,
  table: QueueTable,
  work: Claim,
  { now, delaySeconds }: { now?: Date; delaySeconds?: number } = {},
): Promise<boolean> {
  const delay = delaySeconds ?? Math.min(3600, 5 * 2 ** Math.min(work.attempts, 10));
  return updateOwned(db, table, work, now, (at) => ({
    availableAt: addSeconds(at, delay),
    claimToken: null,
    leaseUntil: null,
  }));
}
