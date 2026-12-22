"use client";

import { useEffect, useRef, useState } from "react";
import { BLINKUT_API, callApi, type PublicStats } from "../../lib/aihacathon/api";
import {
  countdown,
  formatCount,
  formatLatency,
  formatRate,
  formatShare,
  istClock,
} from "../../lib/aihacathon/format";

/**
 * P29 — the running system, right now.
 *
 * Polls the backend's public summary every five seconds while the section is
 * on screen and the tab is visible (the backend caches it for five seconds, so
 * polling faster would only re-read the same numbers). The audit figures are
 * not a dashboard counter: they are inventory auditing every stock row against
 * its reservations, at most every 30 seconds, and the oversold number is the
 * one the whole project exists to keep at zero. If the backend is unreachable
 * the panel says so and shows the last recorded snapshot, labelled.
 */

const POLL_MS = 5000;

interface Recorded {
  source: string;
  stats: PublicStats;
}

export function LiveHealth() {
  const box = useRef<HTMLDivElement | null>(null);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let visible = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const tick = async () => {
      if (stopped) return;
      if (visible && document.visibilityState === "visible") {
        const r = await callApi<PublicStats>("/api/public/stats", { timeoutMs: 6000 });
        if (stopped) return;
        if (r.status === 200 && r.body) {
          setStats(r.body);
          setOffline(null);
        } else {
          setOffline((current) => current ?? "loading");
          const rec = await fetch("/aihacathon/recorded.json")
            .then((x) => (x.ok ? (x.json() as Promise<Recorded>) : null))
            .catch(() => null);
          if (stopped) return;
          if (rec) {
            setStats((current) => current ?? rec.stats);
            setOffline(rec.source);
          } else {
            setOffline("no recorded snapshot available");
          }
        }
        setNow(new Date());
      }
      timer = setTimeout(tick, POLL_MS);
    };

    const io = new IntersectionObserver((entries) => {
      const was = visible;
      visible = entries.some((e) => e.isIntersecting);
      if (visible && !was) {
        if (timer) clearTimeout(timer);
        void tick();
      }
    });
    io.observe(el);
    return () => {
      stopped = true;
      io.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  const audit = stats?.audit;
  const next = stats?.next_game_day ? new Date(stats.next_game_day) : null;

  return (
    <div className="ah-health" ref={box}>
      <p className="ah-health-status" data-live={(stats && !offline) || undefined}>
        <i aria-hidden="true" />
        {stats && !offline
          ? `Live from ${BLINKUT_API.replace(/^https?:\/\//, "")}, refreshed every 5 s`
          : offline && offline !== "loading"
            ? `The live system is unreachable right now. Showing the last recorded snapshot (${offline}).`
            : "Connecting to the live system…"}
      </p>
      <dl className="ah-figures ah-figures-grid">
        <div data-good={(audit && audit.oversold_units === 0) || undefined}>
          <dt>Units oversold</dt>
          <dd>
            {audit ? formatCount(audit.oversold_units) : "—"}
            <small>{audit ? `audit of ${formatCount(audit.stock_rows)} stock rows` : ""}</small>
          </dd>
        </div>
        <div data-good={(audit && audit.mismatched_rows === 0) || undefined}>
          <dt>Stock rows out of balance</dt>
          <dd>
            {audit ? formatCount(audit.mismatched_rows) : "—"}
            <small>{audit ? `${formatCount(audit.sold)} units sold in total` : ""}</small>
          </dd>
        </div>
        <div>
          <dt>Requests</dt>
          <dd>
            {stats ? formatRate(stats.requests_per_second) : "—"}
            <small>{stats ? `${formatShare(stats.error_share)} server errors` : ""}</small>
          </dd>
        </div>
        <div>
          <dt>Reserve, p95</dt>
          <dd>{stats ? formatLatency(stats.reserve_p95_ms) : "—"}</dd>
        </div>
        <div>
          <dt>Checkout, p95</dt>
          <dd>{stats ? formatLatency(stats.checkout_p95_ms) : "—"}</dd>
        </div>
        <div>
          <dt>Catalog read, p95</dt>
          <dd>{stats ? formatLatency(stats.catalog_p95_ms) : "—"}</dd>
        </div>
        <div>
          <dt>Catalog behind inventory</dt>
          <dd>
            {stats ? formatLatency(stats.read_model_lag_p95_ms) : "—"}
            <small>p95, event to read model</small>
          </dd>
        </div>
        <div>
          <dt>Orders, last hour</dt>
          <dd>
            {stats ? formatCount(stats.orders_confirmed_last_hour) : "—"}
            <small>
              {stats ? `${formatCount(stats.dead_letters_last_hour)} events dead-lettered` : ""}
            </small>
          </dd>
        </div>
      </dl>
      {next ? (
        <p className="ah-gameday">
          Every evening a game day stages a real incident on its own store: the next one is at{" "}
          <strong>{istClock(stats?.next_game_day)}</strong> ({countdown(next, now)}). Afterwards,
          ask the{" "}
          <a href={`${BLINKUT_API}/ops`} target="_blank" rel="noopener noreferrer">
            ops copilot
          </a>{" "}
          why checkout errors spiked.
        </p>
      ) : null}
    </div>
  );
}
