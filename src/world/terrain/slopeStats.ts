/**
 * Slope analysis of a place's land on a regular grid: the proof for the
 * MAP-SPEC v2 off-road test ("at least 70% of the land is drivable or walkable,
 * and all of that land is connected") and the data behind the slope map.
 */
import { inPolygon, ringBox, type Polygon } from '../geom';
import type { PlaceTerrain } from './PlaceTerrain';

export const DRIVABLE_DEG = 25;
export const WALKABLE_DEG = 35;

export interface SlopeGrid {
  x0: number;
  y0: number;
  cell: number;
  w: number;
  h: number;
  /** Slope in degrees per cell; NaN where the cell is not land of the polygon. */
  slope: Float32Array;
  height: Float32Array;
}

export interface SlopeStats {
  landCells: number;
  /** Shares of land at or under 25° and 35°. */
  drivable: number;
  walkable: number;
  /** Share of walkable land in the largest connected walkable region. */
  connected: number;
  maxDeg: number;
}

/** Sample heights on node corners and slope per cell (steepest of the two cell diagonals' planes). */
export function slopeGrid(t: PlaceTerrain, poly: Polygon, cell: number): SlopeGrid {
  const b = ringBox(poly[0]!);
  const x0 = Math.floor(b.x0 / cell) * cell, y0 = Math.floor(b.y0 / cell) * cell;
  const w = Math.ceil((b.x1 - x0) / cell), h = Math.ceil((b.y1 - y0) / cell);
  const H = new Float32Array((w + 1) * (h + 1));
  for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) H[j * (w + 1) + i] = t.height(x0 + i * cell, y0 + j * cell);
  const slope = new Float32Array(w * h).fill(NaN), height = new Float32Array(w * h).fill(NaN);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const cx = x0 + (i + 0.5) * cell, cy = y0 + (j + 0.5) * cell;
      if (!inPolygon(cx, cy, poly)) continue;
      const a = H[j * (w + 1) + i]!, bb = H[j * (w + 1) + i + 1]!, c = H[(j + 1) * (w + 1) + i]!, d = H[(j + 1) * (w + 1) + i + 1]!;
      if ((a + bb + c + d) / 4 < 0.05) continue; // lake or a sliver of sea
      const gx = (bb - a + d - c) / (2 * cell), gy = (c - a + d - bb) / (2 * cell);
      slope[j * w + i] = (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI;
      height[j * w + i] = (a + bb + c + d) / 4;
    }
  return { x0, y0, cell, w, h, slope, height };
}

export function slopeStats(g: SlopeGrid): SlopeStats {
  let land = 0, drive = 0, walk = 0, maxDeg = 0;
  for (const s of g.slope) {
    if (Number.isNaN(s)) continue;
    land++;
    if (s <= DRIVABLE_DEG) drive++;
    if (s <= WALKABLE_DEG) walk++;
    maxDeg = Math.max(maxDeg, s);
  }
  // Largest 4-connected walkable region.
  const seen = new Uint8Array(g.w * g.h);
  const stack: number[] = [];
  let largest = 0;
  for (let start = 0; start < g.slope.length; start++) {
    if (seen[start] || !(g.slope[start]! <= WALKABLE_DEG)) continue;
    let size = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      size++;
      const i = k % g.w, j = (k - i) / g.w;
      const nb = [i > 0 ? k - 1 : -1, i < g.w - 1 ? k + 1 : -1, j > 0 ? k - g.w : -1, j < g.h - 1 ? k + g.w : -1];
      for (const n of nb) if (n >= 0 && !seen[n] && g.slope[n]! <= WALKABLE_DEG) (seen[n] = 1), stack.push(n);
    }
    largest = Math.max(largest, size);
  }
  return { landCells: land, drivable: drive / land, walkable: walk / land, connected: walk ? largest / walk : 1, maxDeg };
}
