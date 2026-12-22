import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BLINKUT_API, demoStoreId } from "../lib/aihacathon/api";
import { demoApiOrigin } from "../lib/security/headers";
import { outcomeOf, replayAt, runPool, summarize, type Outcome } from "../lib/aihacathon/race";
import { formatOffset, headline, servicesOf, toDisplay } from "../lib/aihacathon/timeline";
import { fitProjection, frameIndex, frameTotals, sellThrough } from "../lib/aihacathon/geo";
import {
  countdown,
  formatCount,
  formatLatency,
  formatRate,
  formatShare,
  istClock,
} from "../lib/aihacathon/format";

/**
 * P29 — the AI Open hackathon project page.
 *
 * The page makes claims ("nothing oversold", "every drill passed seven
 * checks"), and two kinds of test stand behind them here: the pure rules the
 * page uses to read the live system's answers, and the recorded data it
 * replays when the live system is offline. If a re-export ever produced data
 * that contradicted the page's own copy, this file fails before it ships.
 */

describe("reading the race", () => {
  it("classifies every reserve answer, and never counts an error as a sale", () => {
    expect(outcomeOf(201)).toBe("won");
    expect(outcomeOf(409)).toBe("sold-out");
    expect(outcomeOf(429, "WAITING_ROOM")).toBe("queued");
    expect(outcomeOf(429, "RATE_LIMITED")).toBe("shed");
    expect(outcomeOf(429)).toBe("shed");
    expect(outcomeOf(503)).toBe("error");
    expect(outcomeOf(0)).toBe("error"); // no answer at all
  });

  it("computes oversold from what the responses granted", () => {
    const ten: Outcome[] = [...Array(10).fill("won"), ...Array(40).fill("sold-out")];
    expect(summarize(ten, 1, 10)).toMatchObject({
      won: 10,
      soldOut: 40,
      grantedUnits: 10,
      oversold: 0,
      unsold: 0,
    });
    // A hypothetical broken server that granted 12 of 10 would be shown as 2 oversold.
    expect(summarize(Array(12).fill("won"), 1, 10).oversold).toBe(2);
  });

  it("only reports undersell once nothing is in flight or queued", () => {
    expect(summarize(["won", "pending"], 1, 5).unsold).toBe(0);
    expect(summarize(["won", "queued"], 1, 5).unsold).toBe(0);
    expect(summarize(["won", "sold-out"], 1, 5).unsold).toBe(1); // 2 asked, 1 granted, 5 in stock
  });

  it("never runs more than the pool's limit at once, and runs everything", async () => {
    let inFlight = 0,
      peak = 0;
    const done: number[] = [];
    await runPool(
      Array.from({ length: 57 }, (_, i) => i),
      8,
      async (item) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, item % 3));
        done.push(item);
        inFlight--;
      },
    );
    expect(peak).toBeLessThanOrEqual(8);
    expect(done.sort((a, b) => a - b)).toEqual(Array.from({ length: 57 }, (_, i) => i));
  });

  it("replays a recorded race at its own tempo", () => {
    const results = [
      { i: 0, code: 201, start_ms: 0, end_ms: 10 },
      { i: 1, code: 409, start_ms: 0, end_ms: 30 },
    ];
    expect(replayAt(results, 3, 5)).toEqual(["pending", "pending", "pending"]);
    expect(replayAt(results, 3, 10)).toEqual(["won", "pending", "pending"]);
    expect(replayAt(results, 3, 100)).toEqual(["won", "sold-out", "pending"]);
    expect(replayAt(results, 3, 20, 2)).toEqual(["won", "pending", "pending"]); // stretched 2×
  });
});

describe("one order's timeline", () => {
  const steps = [
    { at: "2026-12-22T06:00:00.854Z", service: "checkout", step: "signed webhook received" },
    { at: "2026-12-22T06:00:00.000Z", service: "inventory", step: "units reserved" },
    { at: "2026-12-22T06:00:00.854Z", service: "checkout", step: "order CONFIRMED" },
    { at: "2026-12-22T06:00:00.020Z", service: "checkout", step: "order created" },
    { at: "2026-12-22T06:00:00.859Z", service: "inventory", step: "units sold" },
  ];

  it("orders steps by time, keeps cause before effect on a tie, and measures gaps", () => {
    const d = toDisplay(steps);
    expect(d.map((s) => s.step)).toEqual([
      "units reserved",
      "order created",
      "signed webhook received",
      "order CONFIRMED",
      "units sold",
    ]);
    expect(d.map((s) => s.offsetMs)).toEqual([0, 20, 854, 854, 859]);
    expect(d[2]?.gapMs).toBe(834);
    expect(d[3]?.gapMs).toBe(0);
  });

  it("pulls out the headline numbers", () => {
    // From the order's creation (offset 20), not from the reservation.
    expect(headline(toDisplay(steps))).toEqual({ toConfirmedMs: 834, paymentMs: 834, settleMs: 5 });
    expect(headline([])).toEqual({ toConfirmedMs: null, paymentMs: null, settleMs: null });
  });

  it("formats offsets for people", () => {
    expect(formatOffset(0)).toBe("+0 ms");
    expect(formatOffset(18.4)).toBe("+18 ms");
    expect(formatOffset(1214)).toBe("+1.21 s");
    expect(formatOffset(65_000)).toBe("+1 min 5 s");
    expect(formatOffset(Number.NaN)).toBe("");
  });

  it("lists services in order of first appearance", () => {
    expect(servicesOf(toDisplay(steps))).toEqual(["inventory", "checkout"]);
  });
});

describe("the festival map", () => {
  const points = [
    [12.85, 77.45],
    [13.1, 77.75],
    [12.97, 77.6],
  ] as const;

  it("fits every store inside the drawing, north up and east right", () => {
    const p = fitProjection(points, 400, 300, 10);
    for (const pt of points) {
      const [x, y] = p.project(pt);
      expect(x).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(x).toBeLessThanOrEqual(390 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(y).toBeLessThanOrEqual(290 + 1e-9);
    }
    const [sx, sy] = p.project([12.85, 77.45]);
    const [nx, ny] = p.project([13.1, 77.75]);
    expect(nx).toBeGreaterThan(sx); // east is right
    expect(ny).toBeLessThan(sy); // north is up
  });

  it("keeps the aspect ratio: equal distances look equal", () => {
    const p = fitProjection(points, 400, 400, 0);
    const [ax, ay] = p.project([12.9, 77.5]);
    const [bx] = p.project([12.9, 77.5 + 0.1]);
    const [, cy] = p.project([12.9 + 0.1 * Math.cos((12.975 * Math.PI) / 180), 77.5]);
    expect(Math.abs(bx - ax)).toBeCloseTo(Math.abs(ay - cy), 6);
  });

  it("steps frames and clamps at the end", () => {
    expect(frameIndex(0, 2, 10)).toBe(0);
    expect(frameIndex(4_100, 2, 10)).toBe(2);
    expect(frameIndex(1_000_000, 2, 10)).toBe(9);
    expect(frameIndex(1_000, 2, 10, 4)).toBe(2);
    expect(frameIndex(1_000, 2, 0)).toBe(0);
  });

  it("totals a frame, never counting more than a store had", () => {
    expect(frameTotals([5, 3, 7], [5, 5, 5])).toEqual({
      sold: 13,
      units: 15,
      soldOut: 2,
      share: 13 / 15,
    });
    expect(sellThrough(3, 0)).toBe(0);
    expect(sellThrough(9, 5)).toBe(1);
  });
});

describe("the live panel's numbers", () => {
  it("never prints NaN or null", () => {
    expect(formatLatency(null)).toBe("no traffic");
    expect(formatLatency(Number.NaN)).toBe("no traffic");
    expect(formatLatency(0.4)).toBe("<1 ms");
    expect(formatLatency(4.21)).toBe("4.2 ms");
    expect(formatLatency(123.6)).toBe("124 ms");
    expect(formatLatency(1530)).toBe("1.53 s");
    expect(formatRate(undefined)).toBe("0/s");
    expect(formatRate(0.18)).toBe("0.18/s");
    expect(formatRate(2)).toBe("2/s");
    expect(formatRate(42.4)).toBe("42/s");
    expect(formatRate(1240)).toBe("1.2k/s");
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(0.00012)).toBe("0.01%");
    expect(formatShare(0.015)).toBe("1.5%");
    expect(formatCount(1234567)).toBe("1,234,567");
  });

  it("counts down to the next staged incident", () => {
    const now = new Date("2026-12-22T09:00:00Z");
    expect(countdown(new Date("2026-12-22T14:33:00Z"), now)).toBe("in 5 h 33 min");
    expect(countdown(new Date("2026-12-22T09:04:00Z"), now)).toBe("in 4 min");
    expect(countdown(new Date("2026-12-22T11:00:00Z"), now)).toBe("in 2 h");
    expect(countdown(new Date("2026-12-22T08:00:00Z"), now)).toBe("now");
    expect(istClock("2026-12-22T14:33:00Z")).toBe("20:03 IST");
    expect(istClock("not a date")).toBe("");
  });

  it("allows exactly the backend's origin in the CSP, whatever form the variable takes", () => {
    expect(demoApiOrigin(undefined)).toBe("https://blinkut.shivamsfolio.com");
    expect(demoApiOrigin("")).toBe("https://blinkut.shivamsfolio.com");
    expect(demoApiOrigin("https://1-2-3-4.sslip.io/")).toBe("https://1-2-3-4.sslip.io");
    expect(demoApiOrigin("http://localhost:8000/api")).toBe("http://localhost:8000");
    expect(demoApiOrigin("not a url")).toBe("https://blinkut.shivamsfolio.com");
  });

  it("names the backend and makes per-visit store ids the backend accepts", () => {
    expect(BLINKUT_API).toMatch(/^https?:\/\/[^/]+$/);
    const id = demoStoreId(1_766_000_000_000, () => 0.5);
    expect(id).toMatch(/^demo-[a-z0-9]+-[a-z0-9]+$/);
    expect(id.length).toBeLessThanOrEqual(64);
  });
});

/* ---------- the recorded data the page replays ---------- */

const data = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), "public/aihacathon", name), "utf8"));

describe("recorded data behind the page's claims", () => {
  it("has the 500 dark stores, all in Bengaluru", () => {
    const { stores } = data("stores.json") as { stores: [string, number, number][] };
    expect(stores).toHaveLength(500);
    for (const [id, lat, lng] of stores) {
      expect(id).toMatch(/^store-\d{3}$/);
      expect(lat).toBeGreaterThan(12.8);
      expect(lat).toBeLessThan(13.2);
      expect(lng).toBeGreaterThan(77.4);
      expect(lng).toBeLessThan(77.8);
    }
  });

  it("replays a festival that only ever sells forward and never past a store's stock", () => {
    const f = data("festival.json") as {
      frames: number[][];
      units_per_store: number[];
      totals: { units: number; sold: number };
    };
    expect(f.units_per_store.reduce((a, b) => a + b, 0)).toBe(f.totals.units);
    for (let i = 1; i < f.frames.length; i++) {
      const prev = f.frames[i - 1] ?? [];
      const cur = f.frames[i] ?? [];
      for (let s = 0; s < cur.length; s++) {
        expect(cur[s]).toBeGreaterThanOrEqual(prev[s] ?? 0);
        expect(cur[s]).toBeLessThanOrEqual(f.units_per_store[s] ?? 0);
      }
    }
    const last = f.frames[f.frames.length - 1] ?? [];
    expect(last.reduce((a, b) => a + b, 0)).toBe(f.totals.sold);
  });

  it("shows four drills, each with seven passing checks", () => {
    const { drills } = data("drills.json") as {
      drills: { name: string; checks: { passed: boolean }[]; series: Record<string, unknown[]> }[];
    };
    expect(drills.map((d) => d.name)).toEqual(["broker", "redis", "postgres", "payments"]);
    for (const d of drills) {
      expect(d.checks).toHaveLength(7);
      expect(d.checks.every((c) => c.passed)).toBe(true);
      expect(d.series.purchases_per_s?.length).toBeGreaterThan(3);
    }
  });

  it("recorded a race the server audited as consistent, with nothing oversold", () => {
    const { race, timeline } = data("recorded.json") as {
      race: {
        stock: number;
        results: { code: number }[];
        audit: { oversold: number; consistent: boolean };
      };
      timeline: { steps: { step: string }[] };
    };
    const outcomes = race.results.map((r) => outcomeOf(r.code));
    const summary = summarize(outcomes, 1, race.stock);
    expect(summary.oversold).toBe(0);
    expect(summary.won).toBe(race.stock);
    expect(race.audit).toMatchObject({ oversold: 0, consistent: true });
    expect(timeline.steps.map((s) => s.step)).toContain("units sold");
  });
});
