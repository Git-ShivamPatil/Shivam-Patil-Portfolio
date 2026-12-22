/**
 * P29 — one order's story, prepared for display.
 *
 * The backend assembles the timeline from what each service recorded
 * (inventory's reservation, checkout's order, outbox and webhook inbox,
 * inventory's processed events). This file only orders the steps and works out
 * the gaps between them, which is where the interesting numbers are: how long
 * the payment provider took, how many milliseconds the outbox relay needed,
 * how quickly inventory applied the confirmation.
 */

export interface TimelineStep {
  at: string;
  service: string;
  step: string;
  detail?: string;
}

export interface DisplayStep extends TimelineStep {
  /** Milliseconds since the first step. */
  offsetMs: number;
  /** Milliseconds since the previous step. */
  gapMs: number;
}

export function toDisplay(steps: readonly TimelineStep[]): DisplayStep[] {
  const sorted = [...steps]
    .map((s, order) => ({ s, order, t: Date.parse(s.at) }))
    .filter((x) => Number.isFinite(x.t))
    // Stable on ties: the server already orders cause before effect when two
    // steps share a transaction timestamp.
    .sort((a, b) => a.t - b.t || a.order - b.order);
  const first = sorted[0]?.t ?? 0;
  return sorted.map((x, i) => ({
    ...x.s,
    offsetMs: x.t - first,
    gapMs: i === 0 ? 0 : x.t - (sorted[i - 1]?.t ?? x.t),
  }));
}

/** "+18 ms", "+1.21 s", "+2 min 5 s". */
export function formatOffset(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `+${Math.round(ms)} ms`;
  if (ms < 60_000) return `+${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `+${minutes} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/** The services that appear, in order of first appearance, for the legend. */
export function servicesOf(steps: readonly TimelineStep[]): string[] {
  const seen: string[] = [];
  for (const s of steps) if (!seen.includes(s.service)) seen.push(s.service);
  return seen;
}

/**
 * The headline numbers a reader wants from a timeline: how long from checkout
 * to a confirmed order, the payment provider's share of it, and how long the
 * rest of the system took to catch up once the order was paid. Measured from
 * the order's creation, not from the reservation, so the time a person took to
 * press "check out" is not counted as the system's.
 */
export function headline(steps: readonly DisplayStep[]): {
  toConfirmedMs: number | null;
  paymentMs: number | null;
  settleMs: number | null;
} {
  const find = (name: string) => steps.find((s) => s.step === name);
  const created = find("order created");
  const webhook = find("signed webhook received") ?? find("payment status recovered");
  const confirmed = find("order CONFIRMED");
  const sold = find("units sold");
  return {
    toConfirmedMs: confirmed && created ? confirmed.offsetMs - created.offsetMs : null,
    paymentMs: created && webhook ? webhook.offsetMs - created.offsetMs : null,
    settleMs: confirmed && sold ? sold.offsetMs - confirmed.offsetMs : null,
  };
}
