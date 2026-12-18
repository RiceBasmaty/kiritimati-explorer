/**
 * Terrain for one place, from world.json (MAP-SPEC v2) plus world-overrides.json:
 * real coastline, lakes and lagoon; mountain ranges grown from the peak list;
 * rolling hills and foothills; river valleys from the lakes to the sea; beaches
 * and low banks, with cliffs only on real cliff coasts; main roads graded under
 * 12% with gentle cuts and fills; tracks that follow the land.
 *
 * Pure and deterministic (worker, tests, main thread and the build agree).
 * Heights are metres above sea level; coordinates are place-local metres
 * (x east, y south). Everything not given by the data is a DESIGN choice.
 *
 * Imports carry `.ts` extensions so vite.config.ts can load this natively (rivers
 * are traced at build time). No enums or parameter properties for the same reason.
 */
import { lineLength, ringArea, type Ring } from '../geom.ts';
import type { PlaceFile, PlaceHeader, River } from '../data/format.ts';
import { EdgeIndex } from './EdgeIndex.ts';
import { fbm, noise2, ridged, smoothstep as smooth } from './noise.ts';
import { type SegmentHit, SegmentIndex } from './SegmentIndex.ts';

/** Main roads: the drivable surface and the shoulder that blends into the land. */
export const ROAD_HALF_WIDTH = 3.5;
export const ROAD_BLEND = 10;
export const MAX_ROAD_GRADE = 0.12;
/** Causeways and road edges stand at least this far above the sea. */
export const CAUSEWAY_HEIGHT = 0.9;
/** DESIGN: cut and fill beside a main road never steeper than this (0.35 ≈ 19°): no trench walls. */
export const BANK_SLOPE = 0.35;
/** Steepest climb from a summit down to ground that was cut lower (about 33°). */
const SUMMIT_SLOPE = 0.65;
/**
 * DESIGN: where a lake or road keeps the walkable summit cone down, the top still stands at its
 * data height as a crag this steep (≈ 50°). VERIFY with Dmitry: Aoraki is 22 m from a lake
 * polygon, so its lake side is a crag; moving the peak would need an override.
 */
const CRAG_SLOPE = 1.2;
/** Largest spur and gully relief on a mountain flank (m). */
const SPUR_MAX = 20;
/** Slope of the ground where a range meets a beach (about 29°). */
const COAST_RAMP = 0.55;
const BANK_REACH = 150;
/** Track half width (paint and grip; tracks follow the land). */
export const TRACK_HALF_WIDTH = 1.8;
/** DESIGN: lake shores rise from the water at no more than this (≈ 17°). */
const SHORE_SLOPE = 0.3;
/** DESIGN: river valleys: half width of the valley floor shaping (metres). */
const VALLEY = 200;
/** Slope of a river valley's sides (the same as a lake bank). */
const VALLEY_SLOPE = 0.3;

/** Surface classes, for grip, speed, sound and effects. */
export const Surface = {
  DeepSea: 0,
  Lagoon: 1,
  Lake: 2,
  Beach: 3,
  Grass: 4,
  Rock: 5,
  Snow: 6,
  Road: 7,
  Track: 8,
  River: 9,
  Gravel: 10,
  Mud: 11,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export interface Water {
  level: number;
  kind: 'sea' | 'lake' | 'river';
}

export interface TerrainSample {
  h: number;
  /** Signed distance to the sea coast: + on land, − at sea. */
  coast: number;
  surface: Surface;
  /** Lake surface level, when inside a lake. */
  lake?: number;
  /** Open water over this point (sea, lake or river), when its level is above the ground. */
  water?: Water;
  /** Distance to the nearest lake or river (metres, capped at 400). */
  toWater: number;
  /** 0..1: how much of this ground is real sea cliff. */
  cliff: number;
  /** Mountain height here before shaping (metres): rock, scree and snow follow it. */
  mountain: number;
  /** Signed distance across the nearest main road and track (+ left of travel), capped at ±200. */
  road: number;
  track: number;
}

/** DESIGN: land profile behind the beach (metres). VERIFY against Copernicus DEM. */
const PROFILE = {
  atoll: { top: 2.2, beach: 14, hills: 0, foot: 0 },
  high: { top: 4, beach: 10, hills: 4, foot: 12 },
  continent: { top: 5, beach: 12, hills: 5, foot: 14 },
  ice: { top: 8, beach: 6, hills: 3, foot: 6 },
} as const;

/**
 * DESIGN: snow from this height (game metres) in the far south. Real snowlines are near
 * 2,000 m in the Southern Alps (2000^0.62 ≈ 111). VERIFY per place.
 */
const SNOWLINE = (lat: number): number => (lat < -60 ? 0 : lat < -38 ? 105 : Infinity);

interface RoadProfile {
  line: number[];
  h: Float32Array;
  x: Float32Array;
  y: Float32Array;
}
const PROFILE_STEP = 4;
const GRADE_STEP = MAX_ROAD_GRADE * PROFILE_STEP * 0.97;

/** A ridge between two peaks whose slopes meet: a crest with a saddle (pass) in the middle. */
interface Ridge {
  ax: number;
  ay: number;
  ux: number;
  uy: number;
  L: number;
  a: number;
  b: number;
  saddle: number;
}

/** Limit the grade both ways (cut and fill, the way a real road is built). */
function limitGrade(h: Float32Array): void {
  const n = h.length, dh = GRADE_STEP;
  const up = h.slice(), down = h.slice();
  for (let s = 1; s < n; s++) up[s] = Math.max(up[s - 1]! - dh, Math.min(up[s]!, up[s - 1]! + dh));
  for (let s = n - 2; s >= 0; s--) down[s] = Math.max(down[s + 1]! - dh, Math.min(down[s]!, down[s + 1]! + dh));
  for (let s = 0; s < n; s++) h[s] = (up[s]! + down[s]!) / 2;
}

/** Smooth minimum (polynomial, blend width k): softens the crease where two surfaces meet. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
}
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

export interface MountainSample {
  h: number;
  /** Foothill mask, 0..1: near a range or a peak. */
  foot: number;
  /** Distance to the nearest summit relative to its radius (0 at the top). */
  summit: number;
}

export interface PlaceTerrainOptions {
  /** Skip road profiles (tracing rivers at build time does not need them). */
  noRoads?: boolean;
}

const NO_MOUNTAIN: MountainSample = { h: 0, foot: 0, summit: 1 };

interface Shaping {
  water?: Water;
  toWater: number;
  /** Surface level of the nearest lake or river (with toWater). */
  waterLevel?: number;
  lake?: number;
}

export class PlaceTerrain {
  readonly header: PlaceHeader;
  readonly file: PlaceFile;
  readonly coast: EdgeIndex;
  readonly lakes: EdgeIndex[];
  readonly lakeLevel: number[];
  readonly lagoon: EdgeIndex | null;
  readonly mainRoads: SegmentIndex;
  readonly tracks: SegmentIndex;
  readonly rivers: SegmentIndex;
  readonly riverData: River[];
  readonly ridges: Ridge[] = [];
  private readonly roads: RoadProfile[] = [];
  private readonly profile: (typeof PROFILE)[keyof typeof PROFILE];
  readonly snowline: number;
  private readonly seed: number;
  private readonly cliffs: Array<{ index: EdgeIndex; height: number; strength: number }>;
  private readonly lakeBox: Array<[number, number, number, number]>;
  private readonly hits = new Map<number, SegmentHit>();

  constructor(header: PlaceHeader, file: PlaceFile, opts: PlaceTerrainOptions = {}) {
    this.header = header;
    this.file = file;
    const rings: Ring[] = [];
    for (const poly of file.land) for (const r of poly) rings.push(r);
    this.coast = new EdgeIndex(rings, 32);
    this.lakes = file.lakes.map((poly) => new EdgeIndex(poly, 32));
    this.lakeBox = file.lakes.map((poly) => {
      const r = poly[0]!;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) [x0, x1, y0, y1] = [Math.min(x0, r[i]!), Math.max(x1, r[i]!), Math.min(y0, r[i + 1]!), Math.max(y1, r[i + 1]!)];
      return [x0, y0, x1, y1];
    });
    this.lagoon = file.lagoon ? new EdgeIndex([file.lagoon], 32) : null;
    this.mainRoads = new SegmentIndex(file.roads.filter((r) => r.main).map((r) => r.line), 32);
    this.tracks = new SegmentIndex(file.roads.filter((r) => !r.main).map((r) => r.line), 32);
    this.riverData = file.rivers ?? [];
    this.rivers = new SegmentIndex(this.riverData.map((r) => r.line), 32);
    this.profile = PROFILE[header.kind];
    this.snowline = SNOWLINE(header.lat0);
    this.seed = [...header.id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 9973, 7);
    this.cliffs = (file.cliffs ?? []).map((c) => ({ index: new EdgeIndex([c.ring], 64), height: c.height, strength: c.strength }));
    this.buildRidges();

    // Lake level: just under the lowest natural ground on its shore.
    this.lakeLevel = file.lakes.map((poly) => {
      const outer = poly[0]!;
      let m = Infinity;
      for (let i = 0; i < outer.length; i += 2) m = Math.min(m, this.base(outer[i]!, outer[i + 1]!));
      return Math.max(0.3, m - 0.4);
    });

    if (!opts.noRoads) {
      for (const r of file.roads) if (r.main) this.roads.push(this.buildProfile(r.line));
      this.joinRoads();
    }
  }

  // ---------------------------------------------------------------------------
  // Mountains

  /**
   * Ranges: link each peak to its nearest neighbours whose slopes meet. DESIGN: the crest
   * sags to a saddle (a pass) at 45% of the lower peak between them.
   */
  private buildRidges(): void {
    const P = this.file.peaks;
    const seen = new Set<string>();
    P.forEach((a, i) => {
      const near = P.map((b, j) => ({ j, L: Math.hypot(b.x - a.x, b.y - a.y), b }))
        .filter((n) => n.j !== i && n.L < 1.35 * (a.radius + n.b.radius) && n.L > 0.25 * (a.radius + n.b.radius))
        .sort((p, q) => p.L - q.L)
        .slice(0, 2);
      for (const { j, L, b } of near) {
        const key = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.ridges.push({ ax: a.x, ay: a.y, ux: (b.x - a.x) / L, uy: (b.y - a.y) / L, L, a: i, b: j, saddle: 0.45 * Math.min(a.gameM, b.gameM) });
      }
    });
  }

  /** MAP-SPEC v2 peak shape; overlapping peaks take the highest. */
  /**
   * Summit floor: each peak's data cone, but never steeper than a walkable SUMMIT_SLOPE cone from
   * its top. Where a lake, river, road or shore ramp has lowered a mountain, the summit still
   * stands at its data height and can be climbed.
   */
  summitFloor(x: number, y: number): number {
    let top = 0;
    for (const k of this.file.peaks) {
      const r = Math.hypot(x - k.x, y - k.y);
      if (r < k.radius) top = Math.max(top, Math.min(k.gameM * (1 - r / k.radius) ** 1.5, k.gameM - r * SUMMIT_SLOPE));
    }
    return top;
  }

  /** The steep crag core of the nearest peak tops (see CRAG_SLOPE). */
  summitCore(x: number, y: number): number {
    let top = 0;
    for (const k of this.file.peaks) {
      const r = Math.hypot(x - k.x, y - k.y);
      if (r * CRAG_SLOPE < k.gameM) top = Math.max(top, k.gameM - r * CRAG_SLOPE);
    }
    return top;
  }

  peak(x: number, y: number): number {
    let peak = 0;
    for (const k of this.file.peaks) {
      const r = Math.hypot(x - k.x, y - k.y);
      if (r < k.radius) peak = Math.max(peak, k.gameM * (1 - r / k.radius) ** 1.5);
    }
    return peak;
  }

  /**
   * Mountain height: peak cones joined by ridges with passes, then spurs and gullies down
   * the flanks from ridged noise laid along the range (across a cone: radial), so slopes are
   * not smooth cones. Summits keep their exact height.
   */
  private readonly cand: number[] = [];

  mountain(x: number, y: number): MountainSample {
    const P = this.file.peaks;
    if (!P.length) return { h: 0, foot: 0, summit: 1 };
    let best = 0, foot = 0, summit = 1;
    // Every feature that rises here (cone or ridge) with its own frame for the spur noise:
    // along and across it. Spurs are blended between features by a soft maximum, so the
    // ground never jumps where one feature takes over from another.
    const cand = this.cand;
    cand.length = 0;
    for (const k of P) {
      const dx = x - k.x, dy = y - k.y, r = Math.hypot(dx, dy);
      summit = Math.min(summit, r / k.radius);
      foot = Math.max(foot, smooth(k.radius * 2.4, k.radius * 0.8, r));
      // Lobes reach out to radius / 0.7 (noise2 stays within ±1, so lobe >= 0.7).
      if (r >= k.radius / 0.7) continue;
      // An irregular footprint: lobes and bays around the peak; the summit cone itself unchanged.
      const a = Math.atan2(dy, dx);
      const lobe = 1 + 0.3 * noise2(Math.cos(a) * 1.6 + k.x * 0.013, Math.sin(a) * 1.6 + k.y * 0.013, this.seed + 15);
      const re = r * (1 + (lobe - 1) * smooth(0, k.radius * 0.35, r));
      if (re >= k.radius) continue;
      const v = k.gameM * (1 - re / k.radius) ** 1.5;
      best = Math.max(best, v);
      cand.push(v, a * k.radius * 0.55, r);
    }
    for (const g of this.ridges) {
      const px = x - g.ax, py = y - g.ay;
      const t = (px * g.ux + py * g.uy) / g.L;
      if (t <= 0 || t >= 1) continue;
      const q = Math.abs(px * -g.uy + py * g.ux);
      const A = P[g.a]!, B = P[g.b]!;
      const coneA = A.gameM * Math.max(0, 1 - (t * g.L) / A.radius) ** 1.5;
      const coneB = B.gameM * Math.max(0, 1 - ((1 - t) * g.L) / B.radius) ** 1.5;
      const crest = Math.max(coneA, coneB, g.saddle * Math.sqrt(4 * t * (1 - t)));
      const W = Math.max(60, (crest * 1.5) / 0.62);
      foot = Math.max(foot, smooth(W * 2.4, W * 0.8, q));
      if (q >= W) continue;
      // Fade in from each end: past its ends a ridge is wider than the peak cones it joins,
      // and a hard end would leave a wall where the ridge stops.
      const ends = smooth(0, A.radius * 0.5, t * g.L) * smooth(0, B.radius * 0.5, (1 - t) * g.L);
      const v = crest * (1 - q / W) ** 1.5 * ends;
      if (v <= 0) continue;
      best = Math.max(best, v);
      cand.push(v, t * g.L, q);
    }
    if (best <= 0) return { h: 0, foot, summit };
    const s = this.seed;
    // Warp the frame a little so spurs wander.
    const wa = 35 * noise2(x / 310, y / 310, s + 11);
    const wc = 35 * noise2(x / 310 + 5.2, y / 310 - 1.3, s + 12);
    const breakup = fbm(x / 650, y / 650, 2, s + 14);
    const keep = smooth(0.06, 0.3, summit); // summits stay exact
    // Soft maximum over the features: within a few metres of the highest, frames blend.
    const T = 1.5 + 0.04 * best;
    let sw = 0, sh = 0;
    for (let i = 0; i < cand.length; i += 3) {
      const v = cand[i]!;
      if (v < best - 6 * T) continue;
      const w = Math.exp((v - best) / T);
      // Spurs run down the flanks: features long across the range, short along it.
      const spur = ridged((cand[i + 1]! + wa) / 95, (cand[i + 2]! + wc) / 330, 4, s + 13) - 0.42;
      const amp = Math.min(0.22 * v, SPUR_MAX) * keep;
      sw += w;
      sh += w * (v * (1 + 0.1 * breakup * keep) + amp * spur * 2);
    }
    const h = sh / sw;
    return { h: Math.max(0, h), foot, summit };
  }

  // ---------------------------------------------------------------------------
  // Coast

  /** 0..1: real cliff coast here (data regions, mixed with coves where strength < 1, minus beaches). */
  cliffAt(x: number, y: number): number {
    let c = 0;
    for (const k of this.cliffs) {
      if (!k.index.inside(x, y)) continue;
      const n = noise2(x / 85, y / 85, this.seed + 21) * 0.5 + 0.5;
      c = Math.max(c, k.strength >= 1 ? 1 : smooth(1 - k.strength - 0.15, 1 - k.strength + 0.15, n));
    }
    if (c > 0) for (const b of this.file.beaches ?? []) c *= smooth(b.r, b.r + 35, Math.hypot(x - b.x, y - b.y));
    return c;
  }

  private cliffHeight(x: number, y: number): number {
    let h = 0;
    for (const k of this.cliffs) if (k.index.inside(x, y)) h = Math.max(h, k.height);
    return h * (0.85 + 0.3 * (noise2(x / 140, y / 140, this.seed + 22) * 0.5 + 0.5));
  }

  /** Ground before lakes, rivers and roads (also the lake levels and river tracing use this). */
  base(x: number, y: number): number {
    const inside = this.coast.inside(x, y);
    const d = this.coast.dist(x, y, 4000);
    if (!inside) return this.seabed(x, y, d);
    return this.land(x, y, d, this.cliffAt(x, y), this.mountain(x, y));
  }

  private land(x: number, y: number, d: number, cliffIn: number, m: MountainSample): number {
    const p = this.profile;
    // A cliff is a shore feature: inland its region lets go, so the plateau never ends in a step.
    const cliff = cliffIn * smooth(320, 140, d);
    const s = this.seed;
    // Beach then a low bank: 0.2 m at the waterline to about 1.4 m at `beach`, easing up to `top`.
    let h = d < p.beach ? 0.2 + (1.2 * d) / p.beach : p.top - (p.top - 1.4) * Math.exp(-(d - p.beach) / 45);
    if (this.header.kind === 'atoll') {
      // Low dunes on the islets.
      return h + 0.35 * smooth(4, 20, d) * (fbm(x / 35, y / 35, 2, s) * 0.5 + 0.5);
    }
    // Rolling hills everywhere, foothills near the ranges, both fading in behind the shore.
    const inland = smooth(p.beach, p.beach + 180, d);
    const hills = p.hills * (fbm(x / 520, y / 520, 3, s + 1) + 0.6) + p.foot * m.foot * (fbm(x / 240, y / 240, 3, s + 2) * 0.6 + 0.55);
    h += Math.max(0, hills) * inland;
    // Mountains rise from the shore up a walkable ramp; on real cliff coasts over 40 m (a steep shore).
    const ramp = Math.max(0, d - p.beach * 0.5) * COAST_RAMP;
    h += m.h * smooth(0, 40, d) * cliff + smin(m.h, ramp, 4) * (1 - cliff);
    // Real cliff coasts: a wall of `cliffHeight` within a few metres of the waterline.
    if (cliff > 0) {
      const top = this.cliffHeight(x, y) * smooth(0.5, 5, d) + 0.6;
      h = h + (Math.max(h, top + (h - 1.4) * 0.6) - h) * cliff;
    }
    return Math.max(h, 0.25);
  }

  private seabed(x: number, y: number, d: number): number {
    if (this.lagoon?.inside(x, y)) {
      // DESIGN: lagoons are shallow and sandy, 1–4 m.
      const toReef = this.lagoon.dist(x, y, 400);
      return -Math.min(4, 0.5 + Math.min(d, toReef) * 0.05);
    }
    // DESIGN: a short shelf, then a steady drop; atolls fall away fast outside the reef.
    const k = this.header.kind === 'atoll' ? 0.35 : 0.12;
    const reef = this.lagoon ? this.lagoon.dist(x, y, d) : d;
    return -Math.min(40, 0.5 + Math.min(d, reef) * k);
  }

  // ---------------------------------------------------------------------------
  // Lakes and rivers

  /** Index of the lake containing a point, or −1. */
  lakeAt(x: number, y: number): number {
    for (let k = 0; k < this.lakes.length; k++) {
      const b = this.lakeBox[k]!;
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      if (this.lakes[k]!.inside(x, y)) return k;
    }
    return -1;
  }

  /** River level at a hit on the river index. */
  private riverLevel(hit: SegmentHit): number {
    const r = this.riverData[hit.line]!;
    const a = r.level[hit.seg]!, b = r.level[hit.seg + 1] ?? a;
    return a + (b - a) * hit.t;
  }

  /**
   * Ground with lakes and river valleys shaped in, before roads. Lake beds fall gently
   * from the shoreline (no step), shores rise at SHORE_SLOPE at most; rivers sit in a
   * shallow channel (mostly fordable) in a valley that eases into the land around it.
   */
  private shaped(x: number, y: number, inside: boolean, h: number, out: Shaping): number {
    out.toWater = 400;
    if (!inside) return h;
    const k = this.lakeAt(x, y);
    if (k >= 0) {
      const level = this.lakeLevel[k]!;
      const dl = this.lakes[k]!.dist(x, y, 200);
      out.water = { level, kind: 'lake' };
      out.lake = level;
      out.toWater = 0;
      return level - Math.min(7, 0.12 + dl * 0.07);
    }
    for (let i = 0; i < this.lakes.length; i++) {
      const b = this.lakeBox[i]!, level = this.lakeLevel[i]!;
      const reach = Math.max(0, h - level) / SHORE_SLOPE + 20;
      if (x < b[0] - reach || x > b[2] + reach || y < b[1] - reach || y > b[3] + reach) continue;
      const dl = this.lakes[i]!.dist(x, y, reach);
      if (dl < out.toWater) [out.toWater, out.waterLevel] = [dl, level];
      if (dl < reach) h = smin(h, level + 0.08 + dl * SHORE_SLOPE, 2);
    }
    const hit = this.rivers.nearest(x, y, VALLEY);
    if (hit) {
      const r = this.riverData[hit.line]!;
      const level = this.riverLevel(hit), half = r.width / 2;
      const d = Math.max(0, hit.d - half);
      if (d < out.toWater) [out.toWater, out.waterLevel] = [d, level];
      if (hit.d < half) {
        // DESIGN: 0.35–0.8 m deep: fordable, with the odd deeper pool.
        const depth = 0.4 + 0.4 * Math.max(0, noise2(hit.along / 70, hit.line * 3.1, this.seed + 31));
        out.water = { level, kind: 'river' };
        return level - depth * (1 - (hit.d / half) ** 2) ** 0.6 - 0.02;
      }
      // Valley: a gentle floor beside the river, sides rising at VALLEY_SLOPE until they meet the land.
      h = smin(h, level + 0.06 + (hit.d - half) * VALLEY_SLOPE, 2.5);
    }
    return h;
  }

  // ---------------------------------------------------------------------------
  // Roads

  private joinRoads(): void {
    const near = ROAD_HALF_WIDTH + ROAD_BLEND + 4;
    const pairs: Array<[RoadProfile, number, RoadProfile, number]> = [];
    for (let a = 0; a < this.roads.length; a++)
      for (let b = a + 1; b < this.roads.length; b++) {
        const A = this.roads[a]!, B = this.roads[b]!;
        for (let i = 0; i < A.h.length; i++)
          for (let j = 0; j < B.h.length; j++)
            if (Math.abs(A.x[i]! - B.x[j]!) < near && Math.abs(A.y[i]! - B.y[j]!) < near && Math.hypot(A.x[i]! - B.x[j]!, A.y[i]! - B.y[j]!) < near) pairs.push([A, i, B, j]);
      }
    if (!pairs.length) return;
    for (let round = 0; round < 12; round++) {
      for (const [A, i, B, j] of pairs) A.h[i] = B.h[j] = (A.h[i]! + B.h[j]!) / 2;
      for (const r of this.roads) limitGrade(r.h);
    }
  }

  /** Natural ground: land with its mountains, then shaped by lakes and rivers. */
  private ground(x: number, y: number, inside: boolean, cd: number, cliff: number, m: MountainSample, o: Shaping): number {
    const h = inside ? this.land(x, y, cd, cliff, m) : this.seabed(x, y, cd);
    return this.shaped(x, y, inside, h, o);
  }

  /** Ground for a road profile: shaped land, never under a causeway over sea or lake. */
  private roadGround(x: number, y: number): number {
    const inside = this.coast.inside(x, y);
    const d = this.coast.dist(x, y, 4000);
    const o: Shaping = { toWater: 400 };
    const h = this.ground(x, y, inside, d, inside ? this.cliffAt(x, y) : 0, inside ? this.mountain(x, y) : NO_MOUNTAIN, o);
    if (o.water?.kind === 'lake') return o.water.level + CAUSEWAY_HEIGHT;
    // Fords: a road crosses a river at its bed, never far under the water.
    if (o.water?.kind === 'river') return Math.max(h, o.water.level - 0.25);
    return Math.max(CAUSEWAY_HEIGHT, h);
  }

  private buildProfile(line: number[]): RoadProfile {
    const dist = [0];
    for (let i = 2; i < line.length; i += 2) dist.push(dist[dist.length - 1]! + Math.hypot(line[i]! - line[i - 2]!, line[i + 1]! - line[i - 1]!));
    const len = lineLength(line);
    const n = Math.max(2, Math.ceil(len / PROFILE_STEP) + 1);
    const h = new Float32Array(n), xs = new Float32Array(n), ys = new Float32Array(n);
    let seg = 0;
    for (let s = 0; s < n; s++) {
      const t = Math.min(len, s * PROFILE_STEP);
      while (seg < dist.length - 2 && dist[seg + 1]! < t) seg++;
      const f = (t - dist[seg]!) / Math.max(1e-9, dist[seg + 1]! - dist[seg]!);
      const x = line[2 * seg]! + (line[2 * seg + 2]! - line[2 * seg]!) * f;
      const y = line[2 * seg + 1]! + (line[2 * seg + 3]! - line[2 * seg + 1]!) * f;
      xs[s] = x;
      ys[s] = y;
      h[s] = this.roadGround(x, y);
    }
    for (let pass = 0; pass < 4; pass++) for (let s = 1; s < n - 1; s++) h[s] = (h[s - 1]! + 2 * h[s]! + h[s + 1]!) / 4;
    limitGrade(h);
    return { line, h, x: xs, y: ys };
  }

  /**
   * Main-road height at a point: each road within reach pulls the ground to its profile,
   * 1 on the carriageway and fading over ROAD_BLEND; junctions average by weight.
   */
  private roadPull(x: number, y: number): { w: number; h: number; d: number } | null {
    const max = ROAD_HALF_WIDTH + BANK_REACH;
    const hits = this.mainRoads.nearestPerLine(x, y, max, this.hits);
    if (!hits.size) return null;
    let sw = 0, sh = 0, wMax = 0, dMin = Infinity;
    for (const hit of hits.values()) {
      const r = this.roads[hit.line]!;
      const f = hit.along / PROFILE_STEP, s = Math.min(r.h.length - 2, Math.floor(f));
      const bh = r.h[s]! + (r.h[s + 1]! - r.h[s]!) * Math.min(1, f - s);
      const w = 1 - smooth(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + ROAD_BLEND, hit.d);
      const k = w * w + 1e-6;
      sw += k;
      sh += k * bh;
      wMax = Math.max(wMax, w);
      dMin = Math.min(dMin, hit.d);
    }
    return { w: wMax, h: sh / sw, d: dMin };
  }

  // ---------------------------------------------------------------------------
  // Queries

  sample(x: number, y: number): TerrainSample {
    const inside = this.coast.inside(x, y);
    const cd = this.coast.dist(x, y, 4000);
    const coast = inside ? cd : -cd;
    const cliff = inside ? this.cliffAt(x, y) : 0;
    const m = inside ? this.mountain(x, y) : NO_MOUNTAIN;
    const o: Shaping = { toWater: 400 };
    let h = this.ground(x, y, inside, cd, cliff, m, o);
    const lake = o.lake;

    // Main roads: graded profile on the carriageway; the land beside it is cut or filled
    // at BANK_SLOPE at most, blended with a smooth minimum so there is no crease.
    let roadD = 200;
    let roadH = 0;
    if (this.roads.length) {
      const road = this.roadPull(x, y);
      if (road) {
        h = h + (road.h - h) * road.w;
        const e = Math.max(0, road.d - ROAD_HALF_WIDTH) * BANK_SLOPE + 0.3;
        if (lake === undefined && inside && o.water?.kind !== 'river' && road.w < 1) {
          const k = Math.min(1.5, e);
          // The fill never stands higher above a lake or river than its shore slope allows.
          const fill = o.waterLevel === undefined ? road.h - e : Math.min(road.h - e, o.waterLevel + 0.1 + o.toWater * SUMMIT_SLOPE);
          h = smax(smin(h, road.h + e, k), fill, k);
        }
        roadD = road.d;
        roadH = road.h;
      }
    }
    // Summits keep their exact data height (MAP-SPEC), except under a road or water.
    // Summits keep their data height (MAP-SPEC) and stay climbable, except under a road or water.
    if (inside && lake === undefined && !o.water && roadD > ROAD_HALF_WIDTH + 2 && m.summit < 1) {
      const floor = this.summitFloor(x, y);
      let keep = floor;
      // Never a step up from a lake shore, a river bank or a road's edge: the summit cone
      // rises from them at the walkable summit slope at most, except the peak's crag core.
      if (o.waterLevel !== undefined) keep = Math.min(keep, o.waterLevel + 0.1 + o.toWater * SUMMIT_SLOPE);
      if (roadD < 200) keep = Math.min(keep, roadH + 0.3 + Math.max(0, roadD - ROAD_HALF_WIDTH) * SUMMIT_SLOPE);
      if (keep < floor) keep = Math.max(keep, Math.min(floor, this.summitCore(x, y)));
      if (keep > h) h = smax(h, keep, 1.5);
    }

    // Signed distances for road paint and grip.
    const rh = this.mainRoads.nearest(x, y, 200);
    const road = rh ? rh.d * rh.side : 200;
    const th = this.tracks.nearest(x, y, 200);
    const track = th ? th.d * th.side : 200;

    let water = o.water;
    if (!water && h < 0) water = { level: 0, kind: 'sea' };
    if (water && water.level <= h) water = undefined;

    let surface: Surface;
    if (rh && rh.d < ROAD_HALF_WIDTH) surface = Surface.Road;
    else if (water) surface = water.kind === 'lake' ? Surface.Lake : water.kind === 'river' ? Surface.River : !inside && this.lagoon?.inside(x, y) ? Surface.Lagoon : Surface.DeepSea;
    else if (th && th.d < TRACK_HALF_WIDTH) surface = Surface.Track;
    else if (h > this.snowline) surface = Surface.Snow;
    else if (cliff > 0.5 && cd < 8) surface = Surface.Rock;
    else if (o.toWater < 3) surface = Surface.Gravel;
    else if (o.toWater < 10 && h < 1.5 + (lake ?? 0)) surface = Surface.Mud;
    else if (coast < this.profile.beach && h < 1.8) surface = Surface.Beach;
    else surface = Surface.Grass;
    const out: TerrainSample = { h, coast, surface, toWater: o.toWater, cliff, mountain: m.h, road, track };
    if (lake !== undefined) out.lake = lake;
    if (water) out.water = water;
    return out;
  }

  /** Heading (0 = north, clockwise) of the nearest main road within `max` metres, or null. */
  roadHeading(x: number, y: number, max = ROAD_HALF_WIDTH + 2): number | null {
    const hit = this.mainRoads.nearest(x, y, max);
    if (!hit) return null;
    const l = this.mainRoads.lines[hit.line]!;
    const i = hit.seg * 2;
    return Math.atan2(l[i + 2]! - l[i]!, -(l[i + 3]! - l[i + 1]!));
  }

  height(x: number, y: number): number {
    return this.sample(x, y).h;
  }

  /** Water level over a point (sea, lake or river) when it is above the ground, else null. */
  waterAt(x: number, y: number): Water | null {
    return this.sample(x, y).water ?? null;
  }
}

// -----------------------------------------------------------------------------
// Rivers, traced once at build time

/** DESIGN: lakes larger than this (game m²) drain to the sea by a river. */
const RIVER_MIN_LAKE_AREA = 2500;

/**
 * Trace a river from each larger lake's outlet to the sea, along low ground: a least-cost
 * path on a coarse grid (cost grows with height and with any climb), smoothed and given a
 * gentle meander. Where a river reaches an earlier one, it joins it. Levels fall steadily
 * from the lake to the sea. DESIGN: the real drainage is close for the Southern Alps lakes
 * (east and south to the Pacific); VERIFY river by river.
 */
export function traceRivers(header: PlaceHeader, file: PlaceFile): River[] {
  if (!file.lakes.length || header.kind === 'atoll') return [];
  const t = new PlaceTerrain(header, { ...file, rivers: [] }, { noRoads: true });
  const G = 40;
  const [bx0, by0, bx1, by1] = header.bounds;
  const x0 = bx0 - G, y0 = by0 - G;
  const W = Math.ceil((bx1 - bx0) / G) + 3, H = Math.ceil((by1 - by0) / G) + 3;
  const hgt = new Float32Array(W * H), kind = new Int8Array(W * H); // 0 sea, 1 land, 2+k lake, −1 upper slopes of a peak
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = x0 + i * G, y = y0 + j * G, c = j * W + i;
      if (!t.coast.inside(x, y)) continue;
      const k = t.lakeAt(x, y);
      kind[c] = k >= 0 ? 2 + k : 1;
      hgt[c] = k >= 0 ? t.lakeLevel[k]! : t.base(x, y);
      // Rivers keep off the upper flanks of peaks, and off ground the summit floor would raise
      // (a channel there would be a slot canyon).
      if (k < 0 && (t.mountain(x, y).summit < 0.45 || t.summitFloor(x, y) > 8)) kind[c] = -1;
    }
  // Dijkstra from the sea inland: cost of the river flowing from n down to c.
  const cost = new Float32Array(W * H).fill(Infinity), next = new Int32Array(W * H).fill(-1);
  const heap: Array<[number, number]> = [];
  const push = (c: number, v: number): void => {
    heap.push([v, c]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  for (let c = 0; c < W * H; c++)
    if (kind[c] === 0) {
      const i = c % W, j = (c - i) / W;
      // Only sea cells touching land start a river mouth.
      let coastal = false;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di, nj = j + dj;
        if (ni >= 0 && nj >= 0 && ni < W && nj < H && kind[nj * W + ni] === 1) coastal = true;
      }
      if (coastal) {
        cost[c] = 0;
        push(c, 0);
      }
    }
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
  while (heap.length) {
    const [v, c] = pop();
    if (v > cost[c]!) continue;
    if (kind[c]! >= 2) continue; // lakes are destinations, not passages
    const i = c % W, j = (c - i) / W;
    for (const [di, dj] of N8) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni;
      if (kind[n] === 0 || kind[n] === -1) continue;
      const len = Math.hypot(di, dj) * G;
      const climb = Math.max(0, hgt[c]! - hgt[n]!); // water would flow uphill from n to c
      const nv = v + len * (1 + Math.max(0, hgt[n]!) / 25) + climb * 400;
      if (nv < cost[n]!) {
        cost[n] = nv;
        next[n] = c;
        push(n, nv);
      }
    }
  }
  // Lakes by size, largest first; each river starts at the lake's cheapest shore cell.
  const order = file.lakes
    .map((poly, k) => ({ k, area: Math.abs(ringArea(poly[0]!)) }))
    .filter((l) => l.area >= RIVER_MIN_LAKE_AREA)
    .sort((a, b) => b.area - a.area);
  const used = new Map<number, { river: number; vertex: number }>();
  const rivers: River[] = [];
  for (const { k, area } of order) {
    let start = -1, best = Infinity;
    for (let c = 0; c < W * H; c++) {
      if (kind[c] !== 2 + k) continue;
      const i = c % W, j = (c - i) / W;
      for (const [di, dj] of N8) {
        const n = (j + dj) * W + (i + di);
        if (kind[n] === 1 && cost[n]! < best) [best, start] = [cost[n]!, n];
      }
    }
    if (start < 0 || !Number.isFinite(best)) continue;
    const cells: number[] = [];
    let join: { river: number; vertex: number } | null = null;
    for (let c = start; c >= 0 && kind[c] !== 0; c = next[c]!) {
      const u = used.get(c);
      if (u) {
        join = u;
        break;
      }
      cells.push(c);
      if (kind[c]! >= 2) break; // reached another lake: it continues from there
    }
    if (cells.length < 3) continue;
    // Centre line: cell centres, smoothed (Chaikin), with a gentle meander.
    let pts: Array<[number, number]> = cells.map((c) => [x0 + (c % W) * G, y0 + Math.floor(c / W) * G]);
    if (join) {
      const r = rivers[join.river]!;
      pts.push([r.line[join.vertex * 2]!, r.line[join.vertex * 2 + 1]!]);
    } else {
      // Run on to the coast.
      const last = cells[cells.length - 1]!, n = next[last]!;
      if (n >= 0) pts.push([x0 + (n % W) * G, y0 + Math.floor(n / W) * G]);
    }
    for (let pass = 0; pass < 3; pass++) {
      const q: Array<[number, number]> = [pts[0]!];
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!;
        q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      q.push(pts[pts.length - 1]!);
      pts = q;
    }
    let along = 0;
    pts = pts.map(([x, y], i) => {
      if (i > 0) along += Math.hypot(x - pts[i - 1]![0], y - pts[i - 1]![1]);
      if (i === 0 || i === pts.length - 1) return [x, y];
      const [px, py] = pts[i - 1]!, [nx, ny] = pts[i + 1]!;
      const dx = nx - px, dy = ny - py, l = Math.hypot(dx, dy) || 1;
      const m = 11 * noise2(along / 160, k * 7.7, 41) * smooth(0, 60, along);
      return [x + (-dy / l) * m, y + (dx / l) * m];
    });
    const lens = [0];
    for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
    const total = lens[lens.length - 1]!;
    const top = t.lakeLevel[k]!;
    const end = join ? Math.min(top - 0.2, rivers[join.river]!.level[join.vertex]!) : 0.12;
    const level = lens.map((s) => Math.round((top - 0.15 + (end - top + 0.15) * (s / total) ** 0.9) * 100) / 100);
    const idx = rivers.length;
    const line = pts.flatMap(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    rivers.push({ lake: k, line, level, width: Math.round(Math.min(14, 6 + Math.sqrt(area) / 25)) });
    // Remember the cells, so later rivers join this one at its nearest vertex.
    cells.forEach((c) => {
      const cx = x0 + (c % W) * G, cy = y0 + Math.floor(c / W) * G;
      let bv = 0, bd = Infinity;
      for (let v = 0; v < pts.length; v++) {
        const dd = Math.hypot(pts[v]![0] - cx, pts[v]![1] - cy);
        if (dd < bd) [bd, bv] = [dd, v];
      }
      used.set(c, { river: idx, vertex: bv });
    });
  }
  return rivers;
}
