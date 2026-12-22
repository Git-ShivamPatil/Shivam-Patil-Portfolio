/**
 * P29 — number formatting for the live panels. Kept pure and tested because a
 * live dashboard that prints "NaN ms" or "null" the first time traffic is
 * quiet looks broken in exactly the moment someone is looking at it.
 */

/** "12.3 ms", "1.24 s", or "no traffic" for a latency the server could not measure. */
export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "no traffic";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/** "0.18/s", "42/s", "1.2k/s". */
export function formatRate(perSecond: number | null | undefined): string {
  if (
    perSecond === null ||
    perSecond === undefined ||
    !Number.isFinite(perSecond) ||
    perSecond <= 0
  )
    return "0/s";
  if (perSecond < 10) return `${perSecond.toFixed(2).replace(/\.?0+$/, "")}/s`;
  if (perSecond < 1000) return `${Math.round(perSecond)}/s`;
  return `${(perSecond / 1000).toFixed(1)}k/s`;
}

/** "0%", "0.01%", "1.5%". */
export function formatShare(share: number | null | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(share) || share <= 0) return "0%";
  const pct = share * 100;
  return `${pct < 0.1 ? pct.toFixed(2) : pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}

/** "12,345". Indian digit grouping would read oddly next to the English copy. */
export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("en-US");
}

/** "in 7 h 3 min", "in 4 min", "now". */
export function countdown(to: Date, now: Date): string {
  const ms = to.getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 30_000) return "now";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `in ${hours} h` : `in ${hours} h ${rest} min`;
}

/** "20:03 IST" for a time on the backend's clock, shown in India time. */
export function istClock(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST`;
}
