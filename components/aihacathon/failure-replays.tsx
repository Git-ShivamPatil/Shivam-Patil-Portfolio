"use client";

import { useEffect, useRef, useState } from "react";
import { smoothPath } from "../../lib/chart-path";

/**
 * P29 — the failure drills, replayed from what Prometheus recorded.
 *
 * Each drill broke one dependency on purpose (the broker, Redis, Postgres, the
 * payment provider) while purchases kept arriving, fixed it, and then checked
 * seven invariants. Nothing here is simulated: the series are the backend's own
 * metrics over the drill's window, exported by scripts/tools/export_showcase.py,
 * and the checks are the drill script's verdicts. The page only draws them.
 */

type Point = [t: number, v: number | null];

interface Drill {
  name: string;
  title: string;
  orders: number;
  codes: Record<string, number>;
  observed: Record<string, unknown>;
  checks: { check: string; passed: boolean; detail: string }[];
  phases: Record<string, number>;
  series: Record<string, Point[]>;
}

interface DrillsFile {
  source: string;
  drills: Drill[];
}

const STORY: Record<string, { what: string; series: { key: string; label: string }[] }> = {
  broker: {
    what: "Redpanda, the event broker, was stopped for 20 seconds. Purchases did not notice: each change was committed with its event in the outbox table, and the events simply waited there. When the broker came back, the relays drained the backlog in batches of up to 5,000.",
    series: [
      { key: "purchases_per_s", label: "Purchases per second" },
      { key: "outbox_backlog", label: "Events waiting in the outboxes" },
      { key: "read_model_lag_ms", label: "Catalog lag (ms, p95)" },
    ],
  },
  redis: {
    what: "Redis was frozen for 15 seconds. The gateway's rate limits and waiting room failed open within 50 ms each, the catalog served from memory and Postgres, and the payment mock (which keeps its state in Redis) paused; payments were created on retry.",
    series: [
      { key: "purchases_per_s", label: "Purchases per second" },
      { key: "redis_failures_per_s", label: "Redis calls failing open, per second" },
      { key: "provider_errors_per_s", label: "Payment calls retried, per second" },
    ],
  },
  postgres: {
    what: "Postgres was restarted mid-sale. Reserves answered 503 with Retry-After within milliseconds instead of hanging, the catalog served its cached pages, and the consumers retried without dead-lettering anything. Nothing half-applied.",
    series: [
      { key: "purchases_per_s", label: "Purchases per second" },
      { key: "reserve_errors_per_s", label: "Fast 503s on reserve, per second" },
      { key: "outbox_backlog", label: "Events waiting in the outboxes" },
    ],
  },
  payments: {
    what: "The payment provider was stopped for 20 seconds. Orders were still created; the payment-retry loop created each payment once the provider was back, and the signed webhooks confirmed them. No order was lost or charged twice.",
    series: [
      { key: "purchases_per_s", label: "Purchases per second" },
      { key: "provider_errors_per_s", label: "Payment calls retried, per second" },
      { key: "confirmations_per_s", label: "Orders confirmed per second" },
    ],
  },
};

const W = 640;
const SH = 64;

function Spark({
  points,
  label,
  t0,
  t1,
  broken,
  fixed,
  playhead,
}: {
  points: Point[];
  label: string;
  t0: number;
  t1: number;
  broken: number;
  fixed: number;
  playhead: number;
}) {
  const valid = points.filter((p): p is [number, number] => p[1] !== null);
  const peak = Math.max(1e-9, ...valid.map((p) => p[1]));
  const x = (t: number) => ((t - t0) / Math.max(1e-9, t1 - t0)) * W;
  const y = (v: number) => SH - 4 - (v / peak) * (SH - 10);
  const shown = valid.filter((p) => p[0] <= playhead);
  const path = smoothPath(
    shown.map(([t, v]) => [Math.round(x(t) * 10) / 10, Math.round(y(v) * 10) / 10]),
  );
  const last = shown[shown.length - 1];
  return (
    <figure className="ah-spark">
      <figcaption>
        <span>{label}</span>
        <span className="ah-spark-value">{last ? formatValue(last[1]) : "—"}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${SH}`} preserveAspectRatio="none" aria-hidden="true">
        <rect
          className="ah-outage"
          x={x(broken)}
          y={0}
          width={Math.max(2, x(fixed) - x(broken))}
          height={SH}
        />
        <path d={path} />
        <line className="ah-playhead" x1={x(playhead)} x2={x(playhead)} y1={0} y2={SH} />
      </svg>
      <span className="ah-spark-peak">peak {formatValue(peak)}</span>
    </figure>
  );
}

function formatValue(v: number): string {
  if (v >= 100) return Math.round(v).toLocaleString("en-US");
  if (v >= 10) return v.toFixed(0);
  return v.toFixed(1).replace(/\.0$/, "");
}

export function FailureReplays() {
  const [data, setData] = useState<DrillsFile | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState("broker");
  const [playhead, setPlayhead] = useState<number>(Infinity);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/aihacathon/drills.json")
      .then((r) =>
        r.ok ? (r.json() as Promise<DrillsFile>) : Promise.reject(new Error(String(r.status))),
      )
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);

  const drill = data?.drills.find((d) => d.name === active);
  const story = STORY[active];
  const t0 = drill
    ? Math.min(...Object.values(drill.series).flatMap((s) => s.map((p) => p[0])))
    : 0;
  const t1 = drill
    ? Math.max(...Object.values(drill.series).flatMap((s) => s.map((p) => p[0])))
    : 1;

  const replay = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setPlayhead(Infinity);
      return;
    }
    const started = performance.now();
    const duration = 6000;
    const step = () => {
      const p = Math.min(1, (performance.now() - started) / duration);
      setPlayhead(t0 + p * (t1 - t0));
      frame.current = p < 1 ? requestAnimationFrame(step) : null;
    };
    frame.current = requestAnimationFrame(step);
  };

  if (failed) return <p className="ah-note">The recorded drills could not be loaded.</p>;
  if (!data || !drill || !story) return <p className="ah-note">Loading the recorded drills…</p>;

  const passed = drill.checks.filter((c) => c.passed).length;

  return (
    <div className="ah-drills">
      <div className="ah-tabs" role="tablist" aria-label="Failure drills">
        {data.drills.map((d) => (
          <button
            key={d.name}
            type="button"
            role="tab"
            aria-selected={d.name === active}
            onClick={() => {
              setActive(d.name);
              setPlayhead(Infinity);
            }}
          >
            {d.title}
          </button>
        ))}
      </div>
      <div className="ah-panel" role="tabpanel">
        <p>{story.what}</p>
        <div className="ah-sparks">
          {story.series.map((s) => (
            <Spark
              key={s.key}
              label={s.label}
              points={drill.series[s.key] ?? []}
              t0={t0}
              t1={t1}
              broken={0}
              fixed={drill.phases.fixed ?? 0}
              playhead={playhead}
            />
          ))}
        </div>
        <div className="ah-drill-foot">
          <button type="button" className="ah-button ah-button-quiet" onClick={replay}>
            Replay the drill
          </button>
          <span className="ah-legend-outage">
            <i /> outage ({Math.round(drill.phases.fixed ?? 0)} s)
          </span>
          <span>
            {drill.orders} purchases during the drill · {passed} of {drill.checks.length} checks
            passed
          </span>
        </div>
        <ul className="ah-checks">
          {drill.checks.map((c) => (
            <li key={c.check} data-passed={c.passed || undefined}>
              <span aria-hidden="true">{c.passed ? "✓" : "✗"}</span>
              <span>
                {c.check}
                <small>{c.detail}</small>
              </span>
            </li>
          ))}
        </ul>
        <p className="ah-source">Recorded data: {data.source}.</p>
      </div>
    </div>
  );
}
