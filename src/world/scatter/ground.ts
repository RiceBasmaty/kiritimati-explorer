/**
 * What the ground looks like at a point, on the CPU: the same layer weights the terrain
 * shader paints (terrainMaterial.ts, FRAGMENT_ALBEDO), from the same detail noise. The
 * scatter rules read these, so grass grows where grass is painted and rocks lie on scree;
 * grass clumps take the colour of the ground they stand on.
 *
 * Keep in step with FRAGMENT_ALBEDO when the shader changes.
 */
import { detailAt } from '../../render/detailNoise';
import type { TerrainPalette } from '../../palettes';
import { type PlaceTerrain, Surface, type TerrainSample } from '../terrain/PlaceTerrain';
import { smoothstep as smooth } from '../terrain/noise';

export interface Ground {
  x: number;
  y: number;
  h: number;
  surface: Surface;
  /** 1 − up.y of the ground normal: 0 flat, 0.18 ≈ 35°, 0.29 ≈ 45°. */
  slope: number;
  moist: number;
  /** Layer weights, 0..1. */
  tussock: number;
  dirt: number;
  scree: number;
  rock: number;
  snow: number;
  sand: number;
  gravel: number;
  mud: number;
  /** Unsigned distances to the nearest main road and track centre lines (m). */
  road: number;
  track: number;
  coast: number;
  toWater: number;
  mountain: number;
  cliff: number;
  water: boolean;
  /** The grass colour painted here (linear RGB). */
  r: number;
  g: number;
  b: number;
}

/** A palette colour in linear RGB (what three.js colours and the shader's uniforms hold). */
export const hex = (s: string): [number, number, number] => {
  const n = parseInt(s.slice(1), 16);
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
};

const memo = new Map<string, [number, number, number][]>();
const colours = (pal: TerrainPalette): [number, number, number][] => {
  let c = memo.get(pal.name);
  if (!c) memo.set(pal.name, (c = [hex(pal.lushGrass), hex(pal.dryGrass), hex(pal.tussock)]));
  return c;
};

const K = [0, 0, 0, 0] as [number, number, number, number];
const M = [0, 0, 0, 0] as [number, number, number, number];
const M2 = [0, 0, 0, 0] as [number, number, number, number];

/** Everything that does not need neighbours: from one terrain sample. */
export function groundFrom(t: PlaceTerrain, pal: TerrainPalette, x: number, y: number, s: TerrainSample, gx: number, gy: number): Ground {
  const h = s.h;
  const sf = s.surface;
  const sea = sf === Surface.DeepSea || sf === Surface.Lagoon;
  const len = Math.hypot(gx, gy, 1);
  const upY = 1 / len, upZ = -gy / len;
  const slope = 1 - upY;
  const moist = Math.min(1, Math.max(0, (1 - s.toWater / 140) * 0.7 + (1 - smooth(2, 12, h)) * 0.25 + (sf === Surface.Mud ? 0.3 : 0)));
  detailAt(x / 1100, y / 1100, K);
  detailAt(x / 47, y / 47, M);
  detailAt(x / 13 + 0.37, y / 13 + 0.37, M2);
  const aspect = Math.max(-1, Math.min(1, -upZ * 3)) * smooth(0.02, 0.1, slope);
  const dry = Math.max(0, Math.min(1, pal.dryness + (0.35 - moist) * 0.8 + (K[3] - 0.5) * 1.2 + (M[3] - 0.5) * 0.5 + aspect * 0.15));
  const tus = Math.max(0, Math.min(1, smooth(pal.tussockFrom, pal.tussockTo, h + (M[3] - 0.5) * 24) * (0.55 + 0.45 * M2[2]) * (1 - moist * 0.6)));
  const [lush, dryC, tusC] = colours(pal) as [[number, number, number], [number, number, number], [number, number, number]];
  const k = smooth(0.2, 0.8, dry);
  const c = [0, 1, 2].map((i) => {
    const grass = lush[i]! + (dryC[i]! - lush[i]!) * k;
    return grass + (tusC[i]! - grass) * tus;
  });
  const mtn = smooth(0.05, 0.4, Math.min(1, s.mountain / 50));
  const scree = smooth(0.08, 0.16, slope + (M[2] - 0.5) * 0.04) * mtn;
  const rock = Math.max(smooth(0.17, 0.27, slope + (M[0] - 0.5) * 0.07), Math.min(1, s.cliff) * smooth(0.04, 0.12, slope));
  const snowBase = sea || s.water ? 0 : smooth(t.snowline - 10, t.snowline + 6, h);
  const snow = smooth(0.3, 0.7, snowBase * (1 - smooth(0.3, 0.45, slope)) + (M[3] - 0.5) * 0.5);
  const sand = sea || sf === Surface.Beach ? 1 : s.coast < 18 && h < 2.4 ? 0.6 * (1 - smooth(1.6, 2.4, h)) : 0;
  return {
    x,
    y,
    h,
    surface: sf,
    slope,
    moist,
    tussock: tus,
    dirt: smooth(0.64, 0.8, M2[3]) * smooth(0.35, 0.65, M[2]) * (1 - moist) * 0.55,
    scree,
    rock,
    snow,
    sand,
    gravel: sf === Surface.Gravel || sf === Surface.Lake || sf === Surface.River ? 1 : 0,
    mud: sf === Surface.Mud ? 1 : 0,
    road: Math.abs(s.road),
    track: Math.abs(s.track),
    coast: s.coast,
    toWater: s.toWater,
    mountain: s.mountain,
    cliff: s.cliff,
    water: !!s.water || sea,
    r: c[0]!,
    g: c[1]!,
    b: c[2]!,
  };
}

/**
 * The ground on a square grid: n × n nodes `step` apart from (x0, y0), slopes from the
 * neighbours (one extra ring is sampled for them).
 */
export function groundGrid(t: PlaceTerrain, pal: TerrainPalette, x0: number, y0: number, n: number, step: number): Ground[] {
  const W = n + 2;
  const samples: TerrainSample[] = new Array(W * W);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) samples[j * W + i] = t.sample(x0 + (i - 1) * step, y0 + (j - 1) * step);
  const out: Ground[] = new Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const at = (a: number, b: number): number => samples[(j + 1 + b) * W + (i + 1 + a)]!.h;
      const gx = (at(1, 0) - at(-1, 0)) / (2 * step), gy = (at(0, 1) - at(0, -1)) / (2 * step);
      out[j * n + i] = groundFrom(t, pal, x0 + i * step, y0 + j * step, samples[(j + 1) * W + (i + 1)]!, gx, gy);
    }
  return out;
}
