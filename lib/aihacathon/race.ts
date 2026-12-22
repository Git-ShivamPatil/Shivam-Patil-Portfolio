/**
 * P29 — the flash-sale race, as pure functions.
 *
 * The arena on the page fires real reserve requests at the live system; this
 * file holds the rules for reading what came back, so they can be asserted
 * rather than eyeballed. The one property the whole project exists for is
 * here as a function: units granted can never exceed units stocked, and the
 * page computes `oversold` from the responses it actually received, then puts
 * it next to the server's own audit. If the two ever disagreed, the page would
 * show it.
 */

export type Outcome = "pending" | "won" | "sold-out" | "queued" | "shed" | "error";

/**
 * How one reserve response is classified.
 *
 * 409 is the brief's "sold out" (the server also uses it for "only N left");
 * 429 is load shedding, and the waiting room is the 429 that says
 * `WAITING_ROOM` and carries a queue position. Anything else (a 5xx, or no
 * answer at all) is an error, never silently counted as a sale.
 */
export function outcomeOf(status: number, errorCode?: string | null): Outcome {
  if (status === 201) return "won";
  if (status === 409) return "sold-out";
  if (status === 429) return errorCode === "WAITING_ROOM" ? "queued" : "shed";
  return "error";
}

export interface RaceSummary {
  won: number;
  soldOut: number;
  queued: number;
  shed: number;
  errors: number;
  pending: number;
  /** Units the responses granted: `won × qty`. */
  grantedUnits: number;
  /** Units granted beyond the stock. The number that must be 0. */
  oversold: number;
  /** Units the responses left unsold although someone asked (undersell). */
  unsold: number;
}

export function summarize(outcomes: readonly Outcome[], qty: number, stock: number): RaceSummary {
  const s: RaceSummary = {
    won: 0,
    soldOut: 0,
    queued: 0,
    shed: 0,
    errors: 0,
    pending: 0,
    grantedUnits: 0,
    oversold: 0,
    unsold: 0,
  };
  for (const outcome of outcomes) {
    if (outcome === "won") s.won++;
    else if (outcome === "sold-out") s.soldOut++;
    else if (outcome === "queued") s.queued++;
    else if (outcome === "shed") s.shed++;
    else if (outcome === "error") s.errors++;
    else s.pending++;
  }
  s.grantedUnits = s.won * qty;
  s.oversold = Math.max(0, s.grantedUnits - stock);
  // Only meaningful once nothing is in flight and nobody is left queueing.
  const demand = outcomes.length * qty;
  s.unsold =
    s.pending === 0 && s.queued === 0 ? Math.max(0, Math.min(stock, demand) - s.grantedUnits) : 0;
  return s;
}

/**
 * Runs `worker` over `items` with at most `concurrency` in flight.
 *
 * A browser opens a handful of connections per host over HTTP/1.1 and
 * multiplexes over HTTP/2; either way, firing 500 fetches at once mostly
 * measures the browser's own queue. A pool keeps the race honest (the server
 * sees real concurrency, at the browser's real limit) and keeps the tab
 * responsive.
 */
export async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let next = 0;
  const lanes = Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index] as T, index);
    }
  });
  await Promise.all(lanes);
}

/** Recorded races are replayed in their real tempo, compressed into `durationMs`. */
export interface RecordedResult {
  i: number;
  code: number;
  start_ms: number;
  end_ms: number;
}

/** The outcome of every buyer at `atMs` into a replay of a recorded race. */
export function replayAt(
  results: readonly RecordedResult[],
  buyers: number,
  atMs: number,
  scale = 1,
): Outcome[] {
  const outcomes: Outcome[] = Array.from({ length: buyers }, () => "pending");
  for (const r of results) {
    if (r.i < buyers && r.end_ms * scale <= atMs) outcomes[r.i] = outcomeOf(r.code);
  }
  return outcomes;
}
