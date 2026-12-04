/**
 * Clean stops for the long-running services. Railway sends SIGTERM on redeploy.
 *
 * A CLI opens `using stop = stopOnSignals("message")` and passes `stop.signal` to its loop,
 * which checks it between items of work and waits with `pause`.
 */
import { setTimeout } from "node:timers/promises";
import { logger } from "./index.ts";

/**
 * A signal that aborts on the first SIGTERM or SIGINT. `item` names the unit of work that
 * finishes before the stop, for the log. Disposing it removes the handlers.
 */
export function stopOnSignals(item: string): { signal: AbortSignal } & Disposable {
  const controller = new AbortController();
  const stop = (name: NodeJS.Signals) => {
    logger.info("Received %s; stopping after the current %s", name, item);
    controller.abort();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return {
    signal: controller.signal,
    [Symbol.dispose]() {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
    },
  };
}

/** Wait `seconds`. Resolves true after the wait, or false as soon as `signal` aborts. */
export function pause(seconds: number, signal?: AbortSignal): Promise<boolean> {
  return setTimeout(seconds * 1000, true, { signal }).catch(() => false);
}
