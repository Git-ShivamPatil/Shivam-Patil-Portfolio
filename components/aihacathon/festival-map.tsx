"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fitProjection,
  frameIndex,
  frameTotals,
  sellThrough,
  type LatLng,
} from "../../lib/aihacathon/geo";
import { formatCount } from "../../lib/aihacathon/format";

/**
 * P29 — the festival, replayed store by store.
 *
 * The brief's scenario at full size: 500 dark stores, 20 hot products each, 5
 * units of each, 50,000 units dropped at once. The dots are the backend's real
 * store rows; each one fills as its units sell, frame by frame, from the
 * confirmed reservations of the run (2-second frames, replayed 20× faster).
 * The data is fetched only when the section comes into view: it is the
 * largest thing on the page and most readers who never scroll here should not
 * pay for it.
 */

interface StoresFile {
  stores: [string, number, number][];
}

interface FestivalFile {
  source: string;
  frame_seconds: number;
  units_per_store: number[];
  frames: number[][];
  totals: { stores: number; units: number; sold: number };
}

const W = 640;
const H = 460;
const SPEED = 20;

export function FestivalMap() {
  const box = useRef<HTMLDivElement | null>(null);
  const [stores, setStores] = useState<StoresFile | null>(null);
  const [festival, setFestival] = useState<FestivalFile | null>(null);
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | null>(null);
  const startedAt = useRef(0);

  // Load when visible. A ref and one observer on it, nothing keyed on the
  // pathname: HANDOFF §2z is the reason that sentence is here.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let cancelled = false;
    const load = () => {
      Promise.all([
        fetch("/aihacathon/stores.json").then((r) =>
          r.ok ? (r.json() as Promise<StoresFile>) : null,
        ),
        fetch("/aihacathon/festival.json").then((r) =>
          r.ok ? (r.json() as Promise<FestivalFile>) : null,
        ),
      ])
        .then(([s, f]) => {
          if (cancelled) return;
          if (!s || !f) return setFailed(true);
          setStores(s);
          setFestival(f);
          setIndex(f.frames.length - 1);
        })
        .catch(() => !cancelled && setFailed(true));
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, []);

  const points = useMemo(() => {
    if (!stores) return [];
    const p = fitProjection(
      stores.stores.map(([, lat, lng]) => [lat, lng] as LatLng),
      W,
      H,
      14,
    );
    return stores.stores.map(([id, lat, lng]) => ({ id, xy: p.project([lat, lng]) }));
  }, [stores]);

  const play = useCallback(() => {
    if (!festival) return;
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setIndex(festival.frames.length - 1);
      return;
    }
    setPlaying(true);
    startedAt.current = performance.now();
    const step = () => {
      const i = frameIndex(
        performance.now() - startedAt.current,
        festival.frame_seconds,
        festival.frames.length,
        SPEED,
      );
      setIndex(i);
      if (i < festival.frames.length - 1) raf.current = requestAnimationFrame(step);
      else {
        raf.current = null;
        setPlaying(false);
      }
    };
    raf.current = requestAnimationFrame(step);
  }, [festival]);

  const frame = festival?.frames[index] ?? [];
  const totals = festival ? frameTotals(frame, festival.units_per_store) : null;
  const seconds = festival ? index * festival.frame_seconds : 0;

  return (
    <div className="ah-festival" ref={box}>
      {failed ? <p className="ah-note">The recorded festival could not be loaded.</p> : null}
      <svg
        className="ah-map"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={
          totals
            ? `500 dark stores across Bengaluru. ${formatCount(totals.sold)} of ${formatCount(totals.units)} units sold ${seconds} seconds into the sale.`
            : "500 dark stores across Bengaluru, loading."
        }
      >
        {points.map((p, i) => {
          const share = festival ? sellThrough(frame[i] ?? 0, festival.units_per_store[i] ?? 0) : 0;
          return (
            <circle
              key={p.id}
              cx={p.xy[0]}
              cy={p.xy[1]}
              r={2.2 + share * 3.6}
              style={{ opacity: 0.18 + share * 0.82 }}
            />
          );
        })}
      </svg>
      <div className="ah-festival-side">
        <dl className="ah-figures ah-figures-stack">
          <div>
            <dt>Into the sale</dt>
            <dd>
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
              <small>replayed {SPEED}× faster</small>
            </dd>
          </div>
          <div>
            <dt>Units sold</dt>
            <dd>
              {totals ? formatCount(totals.sold) : "—"}
              <small>
                {totals
                  ? `of ${formatCount(totals.units)} (${Math.round(totals.share * 100)}%)`
                  : ""}
              </small>
            </dd>
          </div>
          <div data-good>
            <dt>Oversold after the run</dt>
            <dd>
              0<small>0 of 10,000 stock rows inconsistent</small>
            </dd>
          </div>
        </dl>
        <div className="ah-festival-controls">
          <button
            type="button"
            className="ah-button"
            onClick={play}
            disabled={!festival || playing}
          >
            {playing ? "Replaying…" : "Replay the festival"}
          </button>
          <label className="ah-scrub">
            <span>Scrub</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, (festival?.frames.length ?? 1) - 1)}
              value={index}
              disabled={!festival}
              onChange={(e) => {
                if (raf.current !== null) cancelAnimationFrame(raf.current);
                setPlaying(false);
                setIndex(Number(e.target.value));
              }}
            />
          </label>
        </div>
        <p className="ah-source">
          Each dot is a store; it grows and darkens as its 100 units sell.
          {festival ? ` Recorded data: ${festival.source}.` : ""} About one payment in ten was
          declined on purpose, so those units went back on sale; that is why not every store sells
          out.
        </p>
      </div>
    </div>
  );
}
