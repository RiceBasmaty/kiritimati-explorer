/**
 * Placeholder terrain for one place, from world.json only (MAP-SPEC v2):
 * real coastline, lakes and lagoon; mountains from the peak list; main roads
 * flattened to a grade under 12% (with low causeways over short water gaps);
 * dirt tracks follow the land. Pure and deterministic, so it can run in a
 * worker and in tests. Heights are metres above sea level, coordinates are
 * place-local metres (x east, y south).
 *
 * Everything not given by the file is a plain, gentle design choice, marked
 * DESIGN below; Copernicus DEM heights replace it later (MAP-SPEC "Still to verify").
 */
import { lineLength, type Ring } from '../geom';
import type { PlaceFile, PlaceHeader } from '../data/format';
import { EdgeIndex } from './EdgeIndex';

/** Main roads: the drivable surface and the blend to the land beside it. */
export const ROAD_HALF_WIDTH = 3.5;
export const ROAD_BLEND = 9;
export const MAX_ROAD_GRADE = 0.12;
/** Causeways and road edges stand at least this far above the sea. */
export const CAUSEWAY_HEIGHT = 0.9;
/**
 * DESIGN: steepest made or shaped ground: road embankments and lake shores (0.6 ≈ 31°, walkable).
 */
export const BANK_SLOPE = 0.6;
/** How far from a road its embankment can reach (metres). */
const BANK_REACH = 90;
/** Track half width, for colouring only (tracks follow the land). */
export const TRACK_HALF_WIDTH = 2.2;

/** Surface classes, for colour, grip and speed. */
export const enum Surface {
  DeepSea = 0,
  Lagoon = 1,
  Lake = 2,
  Beach = 3,
  Grass = 4,
  Rock = 5,
  Snow = 6,
  Road = 7,
  Track = 8,
}

export interface TerrainSample {
  h: number;
  /** Signed distance to the sea coast: + on land, − at sea. */
  coast: number;
  surface: Surface;
  /** Lake surface level, when inside a lake. */
  lake?: number;
}

/** DESIGN: land profile behind the beach (metres). VERIFY against Copernicus DEM. */
const PROFILE = {
  atoll: { top: 2.2, beach: 14 },
  high: { top: 5, beach: 10 },
  continent: { top: 6, beach: 12 },
  ice: { top: 8, beach: 6 },
} as const;

/** DESIGN: gentle undulation so plains are not billiard tables (high islands only). */
const ROLL_AMP = 2.2;
const ROLL_WAVE = 140;

/**
 * DESIGN: snow from this height in metres (game) in the far south. Real snowlines are near
 * 2,000 m in the Southern Alps (2000^0.62 ≈ 111). VERIFY per place.
 */
const SNOWLINE = (lat: number): number => (lat < -60 ? 0 : lat < -38 ? 105 : Infinity);

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Deterministic value noise in [−1, 1]. */
function vnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const h = (i: number, j: number): number => {
    const s = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

interface RoadProfile {
  line: number[];
  /** Cumulative distance per vertex. */
  dist: number[];
  /** Height samples every PROFILE_STEP metres along the road, and where they are. */
  h: Float32Array;
  x: Float32Array;
  y: Float32Array;
}
const PROFILE_STEP = 4;
const GRADE_STEP = MAX_ROAD_GRADE * PROFILE_STEP * 0.97;

/** Limit the grade both ways (cut and fill, the way a real road is built). */
function limitGrade(h: Float32Array): void {
  const n = h.length, dh = GRADE_STEP;
  const up = h.slice(), down = h.slice();
  for (let s = 1; s < n; s++) up[s] = Math.max(up[s - 1]! - dh, Math.min(up[s]!, up[s - 1]! + dh));
  for (let s = n - 2; s >= 0; s--) down[s] = Math.max(down[s + 1]! - dh, Math.min(down[s]!, down[s + 1]! + dh));
  // The mean of two grade-limited profiles is grade-limited: neither tunnels nor towers.
  for (let s = 0; s < n; s++) h[s] = (up[s]! + down[s]!) / 2;
}

export class PlaceTerrain {
  readonly coast: EdgeIndex;
  readonly lakes: EdgeIndex[];
  readonly lakeLevel: number[];
  readonly lagoon: EdgeIndex | null;
  readonly mainRoads: EdgeIndex;
  readonly tracks: EdgeIndex;
  private readonly roads: RoadProfile[] = [];
  private readonly profile: { top: number; beach: number };
  private readonly snowline: number;
  private readonly seed: number;

  constructor(
    readonly header: PlaceHeader,
    readonly file: PlaceFile,
  ) {
    const rings: Ring[] = [];
    for (const poly of file.land) for (const r of poly) rings.push(r);
    this.coast = new EdgeIndex(rings, 32);
    this.lakes = file.lakes.map((poly) => new EdgeIndex(poly, 32));
    this.lagoon = file.lagoon ? new EdgeIndex([file.lagoon], 32) : null;
    this.mainRoads = new EdgeIndex(file.roads.filter((r) => r.main).map((r) => r.line), 24, false);
    this.tracks = new EdgeIndex(file.roads.filter((r) => !r.main).map((r) => r.line), 24, false);
    this.profile = PROFILE[header.kind];
    this.snowline = SNOWLINE(header.lat0);
    this.seed = [...header.id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 9973, 7);

    // Lake level: just under the lowest natural ground on its shore.
    this.lakeLevel = file.lakes.map((poly) => {
      const outer = poly[0]!;
      let m = Infinity;
      for (let i = 0; i < outer.length; i += 2) m = Math.min(m, this.natural(outer[i]!, outer[i + 1]!));
      return Math.max(0.3, m - 0.4);
    });

    for (const r of file.roads) if (r.main) this.roads.push(this.buildProfile(r.line));
    this.joinRoads();
  }

  /**
   * Where main roads meet or run side by side, make their profiles agree: average the
   * samples that share ground, then limit the grade again, a few rounds.
   */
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

  /** Ground before roads and lakes: beach profile, roll, peaks, cut at the coast. */
  natural(x: number, y: number): number {
    const inside = this.coast.inside(x, y);
    const d = this.coast.dist(x, y, 4000);
    if (!inside) return this.seabed(x, y, d);
    const p = this.profile;
    // Beach: 0.2 m at the waterline to about 1.4 m at `beach` metres, then easing to `top`.
    let h = d < p.beach ? 0.2 + (1.2 * d) / p.beach : p.top - (p.top - 1.4) * Math.exp(-(d - p.beach) / 40);
    if (this.header.kind !== 'atoll') {
      const n = vnoise(x / ROLL_WAVE, y / ROLL_WAVE, this.seed) * 0.7 + vnoise(x / (ROLL_WAVE / 2.7), y / (ROLL_WAVE / 2.7), this.seed + 3) * 0.3;
      h += ROLL_AMP * n * smooth(p.beach, p.beach + 60, d);
      h = Math.max(h, 0.25);
    }
    const peak = this.peak(x, y);
    // Peaks meet the sea in a cliff of at most SEA_CLIFF metres, then a walkable slope.
    // Peak heights are data: where a peak's cone still stands high at the coast (the Southern
    // Alps sit 50–120 m from the west coast in world.json), it meets the sea as a cliff.
    if (peak > h) h += (peak - h) * smooth(0, 5, d);
    return h;
  }

  /** MAP-SPEC v2 peak shape; overlapping peaks take the highest. */
  peak(x: number, y: number): number {
    let peak = 0;
    for (const k of this.file.peaks) {
      const r = Math.hypot(x - k.x, y - k.y);
      if (r < k.radius) peak = Math.max(peak, k.gameM * (1 - r / k.radius) ** 1.5);
    }
    return peak;
  }

  private seabed(x: number, y: number, d: number): number {
    if (this.lagoon?.inside(x, y)) {
      // DESIGN: lagoons are shallow and sandy, 1–4 m.
      const toReef = this.lagoon.dist(x, y, 400);
      return -Math.min(4, 0.5 + Math.min(d, toReef) * 0.05);
    }
    // DESIGN: a short shelf, then a steady drop; atolls fall away fast outside the reef. Where
    // an atoll's lagoon is open to the sea, the reef runs on under water along the lagoon ring.
    const k = this.header.kind === 'atoll' ? 0.35 : 0.12;
    const reef = this.lagoon ? this.lagoon.dist(x, y, d) : d;
    return -Math.min(40, 0.5 + Math.min(d, reef) * k);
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
      // Never below a causeway over sea or lake.
      // Over a lake the road is a causeway just above the water (the natural ground under a
      // lake is not its bed); elsewhere it follows the land, never lower than a sea causeway.
      const k = this.lakes.findIndex((L) => L.inside(x, y));
      h[s] = k >= 0 ? this.lakeLevel[k]! + CAUSEWAY_HEIGHT : Math.max(CAUSEWAY_HEIGHT, this.natural(x, y));
    }
    // Smooth, then limit the grade.
    for (let pass = 0; pass < 3; pass++) for (let s = 1; s < n - 1; s++) h[s] = (h[s - 1]! + 2 * h[s]! + h[s + 1]!) / 4;
    limitGrade(h);
    return { line, dist, h, x: xs, y: ys };
  }

  /**
   * Main-road height at a point: each road within reach pulls the ground to its profile, by a
   * weight that is 1 on its carriageway and fades over ROAD_BLEND. Where roads meet, their
   * profiles are averaged by weight, so junctions have no step.
   */
  private roadPull(x: number, y: number): { w: number; h: number; d: number } | null {
    const max = ROAD_HALF_WIDTH + BANK_REACH;
    let sw = 0, sh = 0, wMax = 0, dMin = Infinity;
    for (const r of this.roads) {
      const l = r.line;
      let best = Infinity, bh = 0;
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2]!, ay = l[i - 1]!, bx = l[i]!, by = l[i + 1]!;
        if (x < Math.min(ax, bx) - max || x > Math.max(ax, bx) + max || y < Math.min(ay, by) - max || y > Math.max(ay, by) + max) continue;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        let t = L2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
        if (d >= best) continue;
        best = d;
        const f = (r.dist[i / 2 - 1]! + t * Math.sqrt(L2)) / PROFILE_STEP, s = Math.min(r.h.length - 2, Math.floor(f));
        bh = r.h[s]! + (r.h[s + 1]! - r.h[s]!) * Math.min(1, f - s);
      }
      if (best >= max) continue;
      const w = 1 - smooth(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + ROAD_BLEND, best);
      // Squared, so the road you stand on dominates; ε keeps far roads from dividing by zero.
      const k = w * w + 1e-6;
      sw += k;
      sh += k * bh;
      wMax = Math.max(wMax, w);
      dMin = Math.min(dMin, best);
    }
    return sw > 0 ? { w: wMax, h: sh / sw, d: dMin } : null;
  }

  sample(x: number, y: number): TerrainSample {
    const inside = this.coast.inside(x, y);
    const cd = this.coast.dist(x, y, 4000);
    const coast = inside ? cd : -cd;
    let h = this.natural(x, y);
    let surface: Surface;
    let lake: number | undefined;
    // Peaks are data: the shaping below (lake shores, road banks) never lowers them, except on a road.
    let peakFloor = inside ? this.peak(x, y) * smooth(0, 5, cd) : 0;
    if (inside) {
      for (let k = 0; k < this.lakes.length; k++) {
        const L = this.lakes[k]!;
        if (!L.inside(x, y)) continue;
        lake = this.lakeLevel[k]!;
        const dl = L.dist(x, y, 200);
        h = Math.min(h, lake - Math.min(6, 0.4 + dl * 0.08));
        peakFloor = 0;
        break;
      }
    }
    // Lake shores rise from the water at no more than BANK_SLOPE.
    if (inside && lake === undefined) {
      for (let k = 0; k < this.lakes.length; k++) {
        const rise = h - (this.lakeLevel[k]! + 0.5);
        if (rise <= 0) continue;
        const dl = this.lakes[k]!.dist(x, y, rise / BANK_SLOPE);
        if (dl < rise / BANK_SLOPE) h = this.lakeLevel[k]! + 0.5 + dl * BANK_SLOPE;
      }
    }
    // Main roads: flattened profile on the carriageway, blended into the land beside it.
    const reach = ROAD_HALF_WIDTH + BANK_REACH;
    const road = this.mainRoads.empty || this.mainRoads.dist(x, y, reach) >= reach ? null : this.roadPull(x, y);
    if (road) {
      h = h + (road.h - h) * road.w;
      // Cut and fill: the land beside a road never rises or falls faster than BANK_SLOPE from it.
      const e = Math.max(0, road.d - ROAD_HALF_WIDTH) * BANK_SLOPE;
      if (lake === undefined && inside) h = Math.min(road.h + e, Math.max(road.h - e, h));
      peakFloor *= 1 - road.w;
    }
    if (peakFloor > 0 && peakFloor > h) h = peakFloor;
    if (road && road.d < ROAD_HALF_WIDTH) surface = Surface.Road;
    else if (lake !== undefined && h < lake) surface = Surface.Lake;
    else if (h < 0) surface = !inside && this.lagoon?.inside(x, y) ? Surface.Lagoon : Surface.DeepSea;
    else if (!this.tracks.empty && this.tracks.dist(x, y, TRACK_HALF_WIDTH) < TRACK_HALF_WIDTH) surface = Surface.Track;
    else if (h > this.snowline) surface = Surface.Snow;
    else if (coast < this.profile.beach && h < 1.6) surface = Surface.Beach;
    else surface = Surface.Grass;
    return lake !== undefined ? { h, coast, surface, lake } : { h, coast, surface };
  }

  /** Heading (0 = north, clockwise) of the nearest main road within `max` metres, or null. */
  roadHeading(x: number, y: number, max = ROAD_HALF_WIDTH + 2): number | null {
    if (this.mainRoads.empty || this.mainRoads.dist(x, y, max) >= max) return null;
    let best = max, heading: number | null = null;
    for (const r of this.roads) {
      const l = r.line;
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2]!, ay = l[i - 1]!, bx = l[i]!, by = l[i + 1]!;
        if (x < Math.min(ax, bx) - max || x > Math.max(ax, bx) + max || y < Math.min(ay, by) - max || y > Math.max(ay, by) + max) continue;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        let t = L2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
        if (d < best) [best, heading] = [d, Math.atan2(dx, -dy)];
      }
    }
    return heading;
  }

  height(x: number, y: number): number {
    return this.sample(x, y).h;
  }
}
