/**
 * P29 — placing 500 dark stores on a drawing, and stepping through the
 * festival replay.
 *
 * The stores are real rows from the backend's database (500 dark stores
 * spread over Bengaluru). An equirectangular projection with a cos(latitude)
 * correction is exact enough over a city 30 km across, and it needs no map
 * library and no tile server: the page draws circles in an SVG.
 */

export type LatLng = readonly [lat: number, lng: number];

export interface Projection {
  project: (point: LatLng) => [x: number, y: number];
  width: number;
  height: number;
}

/**
 * Fits `points` into a `width` × `height` box with `pad` on every side,
 * keeping the aspect ratio (a store 1 km east is as far right as one 1 km
 * north is up).
 */
export function fitProjection(
  points: readonly LatLng[],
  width: number,
  height: number,
  pad = 12,
): Projection {
  if (points.length === 0) return { project: () => [width / 2, height / 2], width, height };
  let minLat = Infinity,
    maxLat = -Infinity,
    minLng = Infinity,
    maxLng = -Infinity;
  for (const [lat, lng] of points) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
  }
  const midLat = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const kx = Math.cos(midLat); // a degree of longitude is shorter than one of latitude
  const spanX = Math.max((maxLng - minLng) * kx, 1e-9);
  const spanY = Math.max(maxLat - minLat, 1e-9);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  return {
    width,
    height,
    project: ([lat, lng]) => [
      offsetX + (lng - minLng) * kx * scale,
      offsetY + (maxLat - lat) * scale,
    ],
  };
}

/** The frame shown at `elapsedMs` into a replay, clamped to the last frame. */
export function frameIndex(
  elapsedMs: number,
  frameSeconds: number,
  frames: number,
  speed = 1,
): number {
  if (frames <= 0) return 0;
  const index = Math.floor((elapsedMs * speed) / 1000 / frameSeconds);
  return Math.max(0, Math.min(frames - 1, index));
}

export interface FrameTotals {
  sold: number;
  units: number;
  /** Stores whose every unit is sold. */
  soldOut: number;
  /** Share of all units sold, 0..1. */
  share: number;
}

export function frameTotals(
  frame: readonly number[],
  unitsPerStore: readonly number[],
): FrameTotals {
  let sold = 0,
    units = 0,
    soldOut = 0;
  for (let i = 0; i < unitsPerStore.length; i++) {
    const u = unitsPerStore[i] ?? 0;
    const s = Math.min(frame[i] ?? 0, u);
    sold += s;
    units += u;
    if (u > 0 && s >= u) soldOut++;
  }
  return { sold, units, soldOut, share: units > 0 ? sold / units : 0 };
}

/** 0..1 sell-through of one store, for its circle. */
export function sellThrough(sold: number, units: number): number {
  return units > 0 ? Math.max(0, Math.min(1, sold / units)) : 0;
}
