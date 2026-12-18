/**
 * Scatter one cell: sample the ground on a grid, then make seeded tries for every kind of
 * the layer, keep the ones the rules allow. Runs in the scatter worker.
 */
import type { TerrainPalette } from '../../palettes';
import type { RawStop } from '../data/format';
import type { PlaceTerrain } from '../terrain/PlaceTerrain';
import { fbm, hash01 } from '../terrain/noise';
import { type Ground, groundGrid } from './ground';
import { CELL, GRID, type ScatterKind, type ScatterLayer } from './rules';

/** Fields blended between grid nodes. */
const NUMERIC = ['h', 'slope', 'moist', 'tussock', 'dirt', 'scree', 'rock', 'snow', 'sand', 'gravel', 'mud', 'road', 'track', 'coast', 'toWater', 'mountain', 'cliff', 'r', 'g', 'b'] as const;

const kindSeed = (id: string): number => [...id].reduce((s, c) => (s * 33 + c.charCodeAt(0)) % 100003, 11);

export interface CellScatter {
  /** Kind ids, in the order of `data`. */
  kinds: string[];
  /** Instances per kind: STRIDE (rules.ts) floats each (x, y place-local; h; rotation; scale; r, g, b). */
  data: Float32Array[];
}

export function scatterCell(
  t: PlaceTerrain,
  pal: TerrainPalette,
  kinds: readonly ScatterKind[],
  stops: readonly RawStop[],
  layer: ScatterLayer,
  x0: number,
  y0: number,
): CellScatter {
  const mine = kinds.filter((k) => k.layer === layer);
  const size = CELL[layer], step = GRID[layer];
  const n = size / step + 1;
  const grid = groundGrid(t, pal, x0, y0, n, step);
  // Nothing to grow on (all water)? Skip the tries.
  if (grid.every((g) => g.water)) return { kinds: mine.map((k) => k.id), data: mine.map(() => new Float32Array(0)) };
  const seed = t.header.id.length * 977 + [...t.header.id].reduce((s, c) => s + c.charCodeAt(0), 0);
  const g: Ground = { ...grid[0]! };
  const blend = (px: number, py: number): Ground => {
    const fx = Math.min(n - 1.0001, Math.max(0, (px - x0) / step)), fy = Math.min(n - 1.0001, Math.max(0, (py - y0) / step));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const a = grid[j * n + i]!, b = grid[j * n + i + 1]!, c = grid[(j + 1) * n + i]!, d = grid[(j + 1) * n + i + 1]!;
    for (const key of NUMERIC) g[key] = (a[key] * (1 - u) + b[key] * u) * (1 - v) + (c[key] * (1 - u) + d[key] * u) * v;
    const near = u < 0.5 ? (v < 0.5 ? a : c) : v < 0.5 ? b : d;
    g.surface = near.surface;
    g.water = a.water || b.water || c.water || d.water;
    g.x = px;
    g.y = py;
    return g;
  };
  const data: Float32Array[] = [];
  for (const k of mine) {
    const ks = kindSeed(k.id) + seed;
    const out: number[] = [];
    const s = k.spacing;
    const i0 = Math.ceil(x0 / s), i1 = Math.ceil((x0 + size) / s), j0 = Math.ceil(y0 / s), j1 = Math.ceil((y0 + size) / s);
    for (let j = j0; j < j1; j++)
      for (let i = i0; i < i1; i++) {
        const px = (i + hash01(i, j, ks)) * s, py = (j + hash01(j, i, ks + 1)) * s;
        const q = blend(px, py);
        if (q.water) continue;
        if (k.clear > 0 && (q.road < 4.9 + k.clear || q.track < 1.95 + k.clear)) continue;
        if (k.stopClear > 0 && stops.some((st) => Math.hypot(st.x - px, st.y - py) < k.stopClear)) continue;
        const cluster = Math.min(1, Math.max(0, 0.5 + fbm(px / 260, py / 260, 3, seed + 300) * 0.9));
        const p = k.chance(q, cluster);
        if (p <= 0 || hash01(i, j, ks + 2) >= p) continue;
        const r3 = hash01(i, j, ks + 3), r4 = hash01(i, j, ks + 4);
        const scale = k.scale[0] + (k.scale[1] - k.scale[0]) * r4;
        const shade = k.shade[0] + (k.shade[1] - k.shade[0]) * hash01(i, j, ks + 5);
        // Grass takes the ground's painted colour; other shapes keep their own, shaded.
        if (k.layer === 'grass') out.push(px, py, q.h, r3 * Math.PI * 2, scale, q.r * shade, q.g * shade, q.b * shade);
        else out.push(px, py, q.h, r3 * Math.PI * 2, scale, shade, shade, shade);
      }
    data.push(Float32Array.from(out));
  }
  return { kinds: mine.map((k) => k.id), data };
}
