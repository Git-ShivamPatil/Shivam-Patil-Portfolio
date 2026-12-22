"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BLINKUT_API,
  callApi,
  demoStoreId,
  idempotencyKey,
  type ApiError,
  type Audit,
  type EvalSetup,
  type Order,
  type Reservation,
  type TimelineDto,
} from "../../lib/aihacathon/api";
import {
  outcomeOf,
  replayAt,
  runPool,
  summarize,
  type Outcome,
  type RecordedResult,
} from "../../lib/aihacathon/race";
import { formatOffset, headline, toDisplay, type DisplayStep } from "../../lib/aihacathon/timeline";

/**
 * P29 — the live race, and the journey of one order through the system.
 *
 * Everything here calls the real backend from the browser: the evaluation hook
 * creates a store for this visit with the stock and the buyers chosen below,
 * every buyer sends a real reserve request with its own token, and the
 * backend's own audit is read back at the end. The page never decides who won;
 * it counts the answers. If the backend is unreachable, the same view replays a
 * race recorded against the same API, and says so.
 */

const STOCK_CHOICES = [10, 50, 100] as const;
const BUYER_CHOICES = [50, 200, 500] as const;
// The browser's own connection limits make more than this pointless.
const CONCURRENCY = 64;

type Phase = "idle" | "seeding" | "racing" | "auditing" | "done" | "replaying" | "replayed";

interface Winner {
  token: string;
  reservationId: string;
}

interface Recorded {
  source: string;
  race: { stock: number; buyers: number; results: RecordedResult[]; audit: Audit };
  timeline: TimelineDto;
}

let recordedCache: Promise<Recorded | null> | null = null;
function loadRecorded(): Promise<Recorded | null> {
  recordedCache ??= fetch("/aihacathon/recorded.json")
    .then((r) => (r.ok ? (r.json() as Promise<Recorded>) : null))
    .catch(() => null);
  return recordedCache;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function LiveDemo() {
  const [stock, setStock] = useState<number>(50);
  const [buyers, setBuyers] = useState<number>(200);
  const [flash, setFlash] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [audit, setAudit] = useState<Audit | null>(null);
  const [raceMs, setRaceMs] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [winner, setWinner] = useState<Winner | null>(null);
  const [recordedSource, setRecordedSource] = useState("");
  // Each race gets a fresh journey panel: keying it on the race replaces its
  // state wholesale instead of resetting it field by field from an effect.
  const [raceId, setRaceId] = useState(0);

  const working = useRef<Outcome[]>([]);
  const frame = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);

  // Up to 500 answers can land within a second; repainting once per frame
  // instead of once per answer keeps the tab responsive.
  const flush = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (alive.current) setOutcomes([...working.current]);
    });
  }, []);

  const replayRecorded = useCallback(async (reason: string) => {
    const rec = await loadRecorded();
    if (!alive.current) return;
    if (!rec) {
      setPhase("idle");
      setNote("The live system is unreachable and the recorded race could not be loaded either.");
      return;
    }
    const { race } = rec;
    setStock(race.stock);
    setBuyers(race.buyers);
    setRecordedSource(rec.source);
    setNote(reason);
    setAudit(null);
    setRaceId((n) => n + 1);
    setPhase("replaying");
    const lastEnd = Math.max(...race.results.map((r) => r.end_ms), 1);
    const duration = prefersReducedMotion() ? 0 : 2400;
    const scale = duration / lastEnd;
    const started = performance.now();
    const step = () => {
      const at = performance.now() - started;
      setOutcomes(replayAt(race.results, race.buyers, duration === 0 ? Infinity : at, scale));
      if (at < duration && alive.current) {
        frame.current = requestAnimationFrame(step);
      } else {
        frame.current = null;
        setOutcomes(replayAt(race.results, race.buyers, Infinity));
        setRaceMs(Math.round(lastEnd));
        setAudit(race.audit);
        setPhase("replayed");
      }
    };
    frame.current = requestAnimationFrame(step);
  }, []);

  const start = useCallback(async () => {
    setNote("");
    setAudit(null);
    setWinner(null);
    setRaceMs(null);
    setRecordedSource("");
    setRaceId((n) => n + 1);
    setPhase("seeding");
    const store = demoStoreId();
    const product = flash ? "sku-demo-flash" : "sku-demo";
    const setup = await callApi<EvalSetup & ApiError>("/api/eval/setup", {
      method: "POST",
      body: {
        store_id: store,
        product_id: product,
        stock,
        users: buyers,
        name: "Festival demo",
        is_flash: flash,
      },
      timeoutMs: 15_000,
    });
    if (!alive.current) return;
    if (setup.status === 429) {
      setPhase("idle");
      setNote(
        `The backend is rate-limiting new races from your network. Try again in ${setup.retryAfter ?? 5} s.`,
      );
      return;
    }
    if (setup.status !== 200 || !setup.body?.users) {
      await replayRecorded(
        `The live system did not answer (${setup.status === 0 ? "unreachable" : `HTTP ${setup.status}`}). Replaying a race recorded against the same API instead.`,
      );
      return;
    }

    const users = setup.body.users;
    working.current = users.map(() => "pending");
    setOutcomes([...working.current]);
    setPhase("racing");
    const raceStarted = performance.now();
    let firstWinner: Winner | null = null;

    await runPool(users, CONCURRENCY, async (user, i) => {
      for (let attempt = 0; attempt < 8 && alive.current; attempt++) {
        const r = await callApi<Reservation & ApiError>("/api/cart/reserve", {
          method: "POST",
          token: user.token,
          body: { store_id: store, product_id: product, qty: 1 },
        });
        const outcome = outcomeOf(r.status, r.body?.error);
        working.current[i] = outcome;
        flush();
        if (outcome === "won" && r.body?.reservation_id && !firstWinner) {
          firstWinner = { token: user.token, reservationId: r.body.reservation_id };
        }
        // Queued and shed buyers do what a polite client does: wait as long as
        // Retry-After says, then try again. Everyone else is finished.
        if (outcome !== "queued" && outcome !== "shed") return;
        await sleep(Math.min(5, r.retryAfter ?? 1) * 1000);
      }
    });
    if (!alive.current) return;
    setRaceMs(Math.round(performance.now() - raceStarted));
    setOutcomes([...working.current]);
    setWinner(firstWinner);

    setPhase("auditing");
    const a = await callApi<Audit>(
      `/api/eval/audit?store_id=${encodeURIComponent(store)}&product_id=${encodeURIComponent(product)}`,
    );
    if (!alive.current) return;
    setAudit(a.status === 200 ? a.body : null);
    setPhase("done");
  }, [buyers, flash, flush, replayRecorded, stock]);

  const summary = summarize(outcomes, 1, stock);
  const busy =
    phase === "seeding" || phase === "racing" || phase === "auditing" || phase === "replaying";
  const finished = phase === "done" || phase === "replayed";

  return (
    <div className="ah-demo">
      <div className="ah-panel">
        <div className="ah-controls" role="group" aria-label="Race settings">
          <fieldset disabled={busy}>
            <legend>Units in stock</legend>
            {STOCK_CHOICES.map((n) => (
              <label key={n} className="ah-choice">
                <input
                  type="radio"
                  name="ah-stock"
                  checked={stock === n}
                  onChange={() => setStock(n)}
                />
                <span>{n}</span>
              </label>
            ))}
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Buyers, all at once</legend>
            {BUYER_CHOICES.map((n) => (
              <label key={n} className="ah-choice">
                <input
                  type="radio"
                  name="ah-buyers"
                  checked={buyers === n}
                  onChange={() => setBuyers(n)}
                />
                <span>{n}</span>
              </label>
            ))}
          </fieldset>
          <label className="ah-toggle">
            <input
              type="checkbox"
              checked={flash}
              disabled={busy}
              onChange={(e) => setFlash(e.target.checked)}
            />
            <span>Flash product (waiting room on)</span>
          </label>
          <button type="button" className="ah-button" onClick={start} disabled={busy}>
            {busy ? "Racing…" : finished ? "Race again" : "Start the race"}
          </button>
        </div>

        <div className="ah-arena" aria-hidden="true" data-phase={phase}>
          {outcomes.length === 0
            ? Array.from({ length: buyers }, (_, i) => <i key={i} data-o="idle" />)
            : outcomes.map((o, i) => <i key={i} data-o={o} />)}
        </div>

        <ul className="ah-legend" aria-hidden="true">
          <li>
            <i data-o="won" /> got a unit
          </li>
          <li>
            <i data-o="sold-out" /> told &ldquo;sold out&rdquo; (409)
          </li>
          <li>
            <i data-o="queued" /> in the waiting room (429)
          </li>
          <li>
            <i data-o="pending" /> waiting for an answer
          </li>
        </ul>

        <div className="ah-result" aria-live="polite">
          {phase === "seeding" ? <p>Creating a store for this visit with {stock} units…</p> : null}
          {phase === "racing" || phase === "replaying" ? (
            <p>
              {summary.won} got a unit · {summary.soldOut} sold out
              {summary.queued > 0 ? ` · ${summary.queued} queued` : ""}
            </p>
          ) : null}
          {phase === "auditing" ? <p>Asking the backend to audit the stock…</p> : null}
          {finished ? (
            <dl className="ah-figures">
              <div>
                <dt>Units granted</dt>
                <dd>
                  {summary.grantedUnits} <small>of {stock}</small>
                </dd>
              </div>
              <div data-good={summary.oversold === 0 || undefined}>
                <dt>Oversold, counted by this page</dt>
                <dd>{summary.oversold}</dd>
              </div>
              <div data-good={(audit && audit.oversold === 0 && audit.consistent) || undefined}>
                <dt>Oversold, by the server&rsquo;s audit</dt>
                <dd>
                  {audit ? audit.oversold : "—"}
                  <small>
                    {audit
                      ? audit.consistent
                        ? "counters consistent"
                        : "INCONSISTENT"
                      : "audit unavailable"}
                  </small>
                </dd>
              </div>
              <div>
                <dt>Race took</dt>
                <dd>
                  {raceMs !== null
                    ? raceMs >= 1000
                      ? `${(raceMs / 1000).toFixed(1)} s`
                      : `${raceMs} ms`
                    : "—"}
                  <small>
                    {summary.soldOut} heard &ldquo;sold out&rdquo;
                    {summary.errors > 0 ? `, ${summary.errors} errors` : ""}
                  </small>
                </dd>
              </div>
            </dl>
          ) : null}
          {note ? <p className="ah-note">{note}</p> : null}
          {recordedSource ? <p className="ah-source">Recorded data: {recordedSource}.</p> : null}
        </div>
      </div>

      <OrderJourney key={raceId} winner={winner} offline={phase === "replayed"} />
    </div>
  );
}

/* ---------------------------------------------------------------------------
   The journey of one order
   ------------------------------------------------------------------------- */

type JourneyPhase = "idle" | "checkout" | "paying" | "tracing" | "done" | "failed";

function OrderJourney({ winner, offline }: { winner: Winner | null; offline: boolean }) {
  const [phase, setPhase] = useState<JourneyPhase>("idle");
  const [steps, setSteps] = useState<DisplayStep[]>([]);
  const [correlation, setCorrelation] = useState("");
  const [checkoutMs, setCheckoutMs] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [recordedSource, setRecordedSource] = useState("");

  const showRecorded = useCallback(async (why: string) => {
    const rec = await loadRecorded();
    if (!rec) {
      setPhase("failed");
      setMessage("The recorded timeline could not be loaded.");
      return;
    }
    setSteps(toDisplay(rec.timeline.steps));
    setCorrelation(rec.timeline.correlation_id);
    setRecordedSource(rec.source);
    setMessage(why);
    setPhase("done");
  }, []);

  const run = useCallback(async () => {
    if (!winner) {
      await showRecorded("Replaying an order recorded against the same API.");
      return;
    }
    setPhase("checkout");
    setMessage("");
    const created = await callApi<Order & ApiError>("/api/checkout", {
      method: "POST",
      token: winner.token,
      headers: { "Idempotency-Key": idempotencyKey() },
      body: { reservation_id: winner.reservationId },
    });
    setCheckoutMs(created.ms);
    if (created.status !== 201 || !created.body?.id) {
      await showRecorded(
        `Checkout did not succeed (HTTP ${created.status}). Showing a recorded order instead.`,
      );
      return;
    }
    const id = created.body.id;
    setPhase("paying");
    let status = created.body.status;
    for (let i = 0; i < 60 && status === "PENDING_PAYMENT"; i++) {
      await sleep(250);
      const o = await callApi<Order>(`/api/orders/${id}`, { token: winner.token });
      if (o.status === 200 && o.body) status = o.body.status;
    }
    setPhase("tracing");
    let timeline: TimelineDto | null = null;
    for (let i = 0; i < 30; i++) {
      const t = await callApi<TimelineDto>(`/api/orders/${id}/timeline`, { token: winner.token });
      if (t.status === 200 && t.body) {
        timeline = t.body;
        const done = t.body.steps.some(
          (s) => s.step === "units sold" || s.step === "units returned",
        );
        if (done) break;
      }
      await sleep(250);
    }
    if (!timeline) {
      await showRecorded("The timeline could not be read. Showing a recorded order instead.");
      return;
    }
    setSteps(toDisplay(timeline.steps));
    setCorrelation(timeline.correlation_id);
    setPhase("done");
  }, [showRecorded, winner]);

  const h = headline(steps);
  const busy = phase === "checkout" || phase === "paying" || phase === "tracing";

  return (
    <div className="ah-panel ah-journey">
      <div className="ah-journey-head">
        <h3>Follow one order</h3>
        <p>
          {winner
            ? "Check out one winning reservation and watch the order cross the system: the saga, the signed webhook, the outbox and the consumers."
            : offline
              ? "The live system is offline, so this shows an order recorded against the same API."
              : "Run the race first to check out one of its winners, or see an order recorded earlier."}
        </p>
        <button type="button" className="ah-button" onClick={run} disabled={busy}>
          {busy
            ? phase === "checkout"
              ? "Checking out…"
              : phase === "paying"
                ? "Waiting for the signed webhook…"
                : "Reading the timeline…"
            : winner
              ? "Check out a winner"
              : "Show a recorded order"}
        </button>
      </div>

      {phase === "done" && steps.length > 0 ? (
        <>
          <dl className="ah-figures ah-figures-small">
            <div>
              <dt>Checkout answered in</dt>
              <dd>
                {checkoutMs !== null && !recordedSource ? `${Math.round(checkoutMs)} ms` : "—"}
              </dd>
            </div>
            <div>
              <dt>Checkout to confirmed</dt>
              <dd>
                {h.toConfirmedMs !== null ? formatOffset(h.toConfirmedMs).slice(1) : "—"}
                <small>
                  {h.paymentMs !== null
                    ? `the payment provider took ${formatOffset(h.paymentMs).slice(1)}`
                    : ""}
                </small>
              </dd>
            </div>
            <div>
              <dt>Inventory caught up</dt>
              <dd>{h.settleMs !== null ? formatOffset(h.settleMs).slice(1) : "—"}</dd>
            </div>
          </dl>
          <ol className="ah-timeline">
            {steps.map((s, i) => (
              <li key={`${s.at}-${i}`} data-service={s.service}>
                <span className="ah-t">{formatOffset(s.offsetMs)}</span>
                <span className="ah-svc">{s.service}</span>
                <span className="ah-step">
                  <strong>{s.step}</strong>
                  {s.detail ? <small>{s.detail}</small> : null}
                </span>
              </li>
            ))}
          </ol>
          <p className="ah-source">
            Every step above shares one correlation id, <code>{correlation}</code>
            {recordedSource ? ` (recorded data: ${recordedSource})` : ""}. It is the same id the
            services log, so the whole purchase can be found in one search.
          </p>
        </>
      ) : null}
      {message ? <p className="ah-note">{message}</p> : null}
      <p className="ah-api">
        API: <code>{BLINKUT_API}</code>
      </p>
    </div>
  );
}
