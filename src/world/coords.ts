/**
 * Real ↔ game coordinates (MAP-SPEC v2, "Real coordinates"). The chart, the
 * HUD and every tool use only `realToGame` and `gameToReal`.
 *
 * - On a place: the MAP-SPEC formula, plus a smooth correction that puts every
 *   stop's real position on its `x`, `y` (stops with `movedM` > 0 are off the
 *   formula). Sydney follows the stand-in law around Circular Quay.
 * - In open sea: the 1:300 ocean layer the file was laid out on, shifted by a
 *   smooth spline of how far each place was pushed apart.
 * - Within COAST_BAND_M of a coast the place's map hands over to the sea's.
 *
 * Known limits (tested in coords.test.ts): places use their own scale and the
 * ocean 1:300, so sea right next to a big place can read as real land of that
 * place; and a 0.04 km² sliver of the Sydney stand-in ring, next to Blue
 * Mountains, folds. Both only affect position labels, and the Sydney package
 * replaces that ring.
 *
 * Longitudes are 0–360 throughout. Game positions are world metres, x east,
 * z south (z = y in world.json).
 */
import { inRing, ringBox, ringDist, type Box } from './geom';

const M_PER_DEG = 111195;
const DEG = Math.PI / 180;

export interface Real {
  lat: number;
  /** 0–360 */
  lon: number;
}
export interface GamePoint {
  x: number;
  z: number;
}

/** What the coordinates need from a place (a subset of the index header). */
export interface CoordPlace {
  id: string;
  x: number;
  y: number;
  lat0: number;
  lon0: number;
  scale: number;
  stops: ReadonlyArray<{ name: string; lat: number; lon: number; x: number; y: number; r: number; movedM: number }>;
  /** Outer coast rings, place-local. */
  outline: ReadonlyArray<ArrayLike<number>>;
}

/** Wendland C2 kernel: 1 at 0, smooth, exactly 0 from `radius` on. */
const wendland = (d: number, radius: number): number => {
  const q = d / radius;
  return q >= 1 ? 0 : (1 - q) ** 4 * (4 * q + 1);
};

/** Solve A·x = b (n × n, row-major) by Gaussian elimination with partial pivoting. */
function solve(A: number[], b: number[], n: number): number[] | null {
  const M = A.slice(), v = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]!) > Math.abs(M[p * n + c]!)) p = r;
    if (Math.abs(M[p * n + c]!) < 1e-12) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k]!, M[c * n + k]!];
      [v[c], v[p]] = [v[p]!, v[c]!];
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c]! / M[c * n + c]!;
      if (!f) continue;
      for (let k = c; k < n; k++) M[r * n + k]! -= f * M[c * n + k]!;
      v[r]! -= f * v[c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = v[r]!;
    for (let k = r + 1; k < n; k++) s -= M[r * n + k]! * x[k]!;
    x[r] = s / M[r * n + r]!;
  }
  return x;
}

/**
 * MAP-SPEC v2: the Sydney outline is a stand-in, magnified around Circular Quay with
 * `r_game = 880 · (r_real / 10800)^0.55`. Inside that radius the map is this law,
 * exactly; it blends into the place map over `blend` metres beyond it.
 */
export interface StandIn {
  place: string;
  /** The stop at the centre (Circular Quay). VERIFY: the "Sydney Harbour" stop is the Quay. */
  stop: string;
  rGame: number;
  rReal: number;
  power: number;
  blend: number;
}
export const STAND_INS: readonly StandIn[] = [
  { place: 'australia', stop: 'Sydney Harbour', rGame: 880, rReal: 10800, power: 0.55, blend: 110 },
];

/** Correction radius per metre a stop was moved (see `PlaceMap`). */
const CORRECTION_REACH = 4;
/**
 * A place with a stop moved further than this uses a thin-plate spline through all its
 * stops (bends the map least); smaller moves use local bumps that leave the rest alone.
 */
const TPS_FROM_M = 600;
const tpsU = (r: number): number => (r > 1e-9 ? r * r * Math.log(r) : 0);

/** One place's map: formula + stop correction, and its inverse. */
export class PlaceMap {
  readonly box: Box;
  private readonly kx: number;
  private readonly ky: number;
  /** Correction centres (game position of each stop used), radii and weights. */
  private readonly cx: number[] = [];
  private readonly cy: number[] = [];
  private readonly cr: number[] = [];
  private readonly ax: number[] = [];
  private readonly ay: number[] = [];
  private tps = false;
  private standIn: (StandIn & { x: number; y: number; lat: number; lon: number }) | undefined;

  constructor(readonly place: CoordPlace) {
    this.kx = (Math.cos(place.lat0 * DEG) * M_PER_DEG) / place.scale;
    this.ky = M_PER_DEG / place.scale;
    this.box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const r of place.outline) ringBox(r, this.box);

    // Stops off the formula. The correction lives in game space, around where each stop
    // really is: there the stops are as far apart as the player sees them, so the field
    // stays gentle (formula space can squeeze two of them into a few metres).
    const si = STAND_INS.find((q) => q.place === place.id);
    const centre = si && place.stops.find((s) => s.name === si.stop);
    if (si && !centre) throw new Error(`coords: stand-in stop ${si.stop} missing on ${place.id}`);
    if (si && centre) this.standIn = { ...si, x: centre.x, y: centre.y, lat: centre.lat, lon: centre.lon };
    const free = place.stops.filter((s) => !this.standIn || Math.hypot(s.x - this.standIn.x, s.y - this.standIn.y) > this.standIn.rGame + this.standIn.blend);
    if (!free.some((s) => s.movedM > 0.5)) return;
    const dx: number[] = [], dy: number[] = [];
    const useTps = free.length >= 3 && free.some((s) => s.movedM > TPS_FROM_M);
    for (const s of free) {
      if (!useTps && s.movedM <= 0.5) continue;
      const [fx, fy] = this.formula(s.lat, s.lon);
      this.cx.push(s.x);
      this.cy.push(s.y);
      this.cr.push(Math.max(80, CORRECTION_REACH * s.movedM + s.r));
      dx.push(s.x - fx);
      dy.push(s.y - fy);
    }
    const n = this.cx.length;
    if (useTps) {
      // Thin-plate spline: kernel r² log r plus an affine part; bends the map as little as possible.
      this.tps = true;
      const N = n + 3, K: number[] = new Array<number>(N * N).fill(0);
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) K[j * N + i] = tpsU(Math.hypot(this.cx[j]! - this.cx[i]!, this.cy[j]! - this.cy[i]!));
        K[j * N + n] = 1; K[j * N + n + 1] = this.cx[j]!; K[j * N + n + 2] = this.cy[j]!;
        K[n * N + j] = 1; K[(n + 1) * N + j] = this.cx[j]!; K[(n + 2) * N + j] = this.cy[j]!;
      }
      const sx = solve(K, [...dx, 0, 0, 0], N), sy = solve(K, [...dy, 0, 0, 0], N);
      if (!sx || !sy) throw new Error(`coords: stop correction for ${place.id} is singular`);
      this.ax.push(...sx);
      this.ay.push(...sy);
      return;
    }
    // Compact bumps, solved so the field is exact at every moved stop.
    const K: number[] = [];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) K.push(wendland(Math.hypot(this.cx[j]! - this.cx[i]!, this.cy[j]! - this.cy[i]!), this.cr[i]!));
    const sx = solve(K, dx, n), sy = solve(K, dy, n);
    if (!sx || !sy) throw new Error(`coords: stop correction for ${place.id} is singular`);
    this.ax.push(...sx);
    this.ay.push(...sy);
  }

  /** MAP-SPEC formula, place-local metres. */
  formula(lat: number, lon: number): [number, number] {
    return [(lon - this.place.lon0) * this.kx, -(lat - this.place.lat0) * this.ky];
  }

  /** Stop correction at a place-local game point (metres to take off before the formula). */
  private correction(x: number, y: number): [number, number] {
    let cx = 0, cy = 0;
    if (this.tps) {
      const n = this.cx.length;
      for (let i = 0; i < n; i++) {
        const u = tpsU(Math.hypot(x - this.cx[i]!, y - this.cy[i]!));
        cx += u * this.ax[i]!;
        cy += u * this.ay[i]!;
      }
      cx += this.ax[n]! + this.ax[n + 1]! * x + this.ax[n + 2]! * y;
      cy += this.ay[n]! + this.ay[n + 1]! * x + this.ay[n + 2]! * y;
      return [cx, cy];
    }
    for (let i = 0; i < this.cx.length; i++) {
      const w = wendland(Math.hypot(x - this.cx[i]!, y - this.cy[i]!), this.cr[i]!);
      if (!w) continue;
      cx += w * this.ax[i]!;
      cy += w * this.ay[i]!;
    }
    return [cx, cy];
  }

  /** Place-local → real: the formula, inverted, after taking the stop correction off. */
  inverse(x: number, y: number): Real {
    const q = this.standIn;
    const rg = q ? Math.hypot(x - q.x, y - q.y) : Infinity;
    if (q && rg < q.rGame + q.blend) {
      // Stand-in law, radial around the centre stop.
      const rr = q.rReal * (rg / q.rGame) ** (1 / q.power);
      const k = rg > 1e-9 ? rr / rg : 0;
      const law = {
        lat: q.lat - ((y - q.y) * k) / M_PER_DEG,
        lon: q.lon + ((x - q.x) * k) / (M_PER_DEG * Math.cos(q.lat * DEG)),
      };
      if (rg <= q.rGame) return law;
      const t = (rg - q.rGame) / q.blend, s = t * t * (3 - 2 * t);
      const out = this.outer(x, y);
      return { lat: law.lat + (out.lat - law.lat) * s, lon: law.lon + (out.lon - law.lon) * s };
    }
    return this.outer(x, y);
  }

  private outer(x: number, y: number): Real {
    const [dx, dy] = this.correction(x, y);
    return { lat: this.place.lat0 - (y - dy) / this.ky, lon: this.place.lon0 + (x - dx) / this.kx };
  }

  /** Real → place-local: Newton on `inverse`, from the formula position (or the stand-in law). */
  forward(lat: number, lon: number): [number, number] {
    let [x, y] = this.formula(lat, lon);
    const q = this.standIn;
    if (q) {
      const ex = (lon - q.lon) * M_PER_DEG * Math.cos(q.lat * DEG), ey = -(lat - q.lat) * M_PER_DEG;
      const rr = Math.hypot(ex, ey);
      if (rr < q.rReal * 1.5) {
        const rg = q.rGame * (rr / q.rReal) ** q.power;
        if (rg <= q.rGame) return rr > 1e-9 ? [q.x + (ex * rg) / rr, q.y + (ey * rg) / rr] : [q.x, q.y];
        [x, y] = rr > 1e-9 ? [q.x + (ex * rg) / rr, q.y + (ey * rg) / rr] : [q.x, q.y];
      }
    }
    if (!this.cx.length && !q) return [x, y];
    for (let it = 0; it < 50; it++) {
      const r = this.inverse(x, y);
      const eLon = (r.lon - lon) * this.kx, eLat = -(r.lat - lat) * this.ky; // in formula metres
      if (eLon * eLon + eLat * eLat < 1e-8) break;
      const h = 0.01;
      const a = this.inverse(x + h, y), b = this.inverse(x, y + h);
      const j11 = ((a.lon - r.lon) * this.kx) / h, j21 = (-(a.lat - r.lat) * this.ky) / h;
      const j12 = ((b.lon - r.lon) * this.kx) / h, j22 = (-(b.lat - r.lat) * this.ky) / h;
      const det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-12) break;
      let sx = (j22 * eLon - j12 * eLat) / det, sy = (-j21 * eLon + j11 * eLat) / det;
      const len = Math.hypot(sx, sy);
      if (len > 500) [sx, sy] = [(sx * 500) / len, (sy * 500) / len]; // damped: the stand-in is steep
      x -= sx;
      y -= sy;
    }
    return [x, y];
  }

  /** Area scale of the game→real map at a place-local point, relative to the formula: < 0 is a fold. */
  stretch(x: number, y: number): number {
    const h = 0.5;
    const r = this.inverse(x, y), a = this.inverse(x + h, y), b = this.inverse(x, y + h);
    const j11 = ((a.lon - r.lon) * this.kx) / h, j21 = (-(a.lat - r.lat) * this.ky) / h;
    const j12 = ((b.lon - r.lon) * this.kx) / h, j22 = (-(b.lat - r.lat) * this.ky) / h;
    return j11 * j22 - j12 * j21;
  }



  /** Distance from a place-local point to the place's bounding box; a lower bound of `coastDistance`. */
  boxDistance(x: number, y: number): number {
    const b = this.box;
    return Math.hypot(Math.max(0, b.x0 - x, x - b.x1), Math.max(0, b.y0 - y, y - b.y1));
  }

  /** Distance (m) from a place-local point to this place's coast; 0 on land. */
  coastDistance(x: number, y: number): number {
    let d = Infinity;
    for (const r of this.place.outline) {
      if (inRing(x, y, r)) return 0;
      d = Math.min(d, ringDist(x, y, r));
    }
    return d;
  }
}

/**
 * The ocean layer (MAP-SPEC v2 "Ocean positions are 1:300"): equirectangular at
 * 1:300 around 25°S, 185°E. world.json's `realX`, `realY` are exactly this for each
 * place's lat0/lon0 (within the file's rounding, see coords.test.ts); the places were
 * then pushed apart, so each has an offset `x − realX`, `y − realY`.
 */
export const OCEAN = { scale: 300, lat: -25, lon: 185 } as const;
const OKX = (Math.cos(OCEAN.lat * DEG) * M_PER_DEG) / OCEAN.scale;
const OKY = M_PER_DEG / OCEAN.scale;
export const oceanXY = (lat: number, lon: number): [number, number] => [(lon - OCEAN.lon) * OKX, -lat * OKY];
const oceanInv = (x: number, y: number): Real => ({ lat: -y / OKY, lon: OCEAN.lon + x / OKX });

/** `influences` lists places up to this multiple of the nearest coast distance. */
const TAPER = 3;
/** Width of the band off each coast where the place's own map hands over to the ocean layer. */
export const COAST_BAND_M = 250;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export class WorldCoords {
  readonly maps: PlaceMap[];
  /**
   * Open sea: game position minus ocean-layer position, as a thin-plate spline through
   * every place's offset (exact at each place origin, as smooth as possible between).
   */
  private readonly sx: number[];
  private readonly sy: number[];

  constructor(places: readonly CoordPlace[]) {
    this.maps = places.map((p) => new PlaceMap(p));
    const n = places.length, N = n + 3;
    const K = new Array<number>(N * N).fill(0), bx: number[] = [], by: number[] = [];
    places.forEach((p, j) => {
      const [ox, oy] = oceanXY(p.lat0, p.lon0);
      bx.push(p.x - ox);
      by.push(p.y - oy);
      places.forEach((q, i) => (K[j * N + i] = tpsU(Math.hypot(p.x - q.x, p.y - q.y) / 1000)));
      const kx = p.x / 1000, ky = p.y / 1000;
      K[j * N + n] = 1; K[j * N + n + 1] = kx; K[j * N + n + 2] = ky;
      K[n * N + j] = 1; K[(n + 1) * N + j] = kx; K[(n + 2) * N + j] = ky;
    });
    const sx = solve(K, [...bx, 0, 0, 0], N), sy = solve(K, [...by, 0, 0, 0], N);
    if (!sx || !sy) throw new Error('coords: ocean offset spline is singular');
    this.sx = sx;
    this.sy = sy;
  }

  /** Offset of the ocean layer at a game point. */
  private seaOffset(x: number, z: number): [number, number] {
    const P = this.maps.length;
    let ox = 0, oy = 0;
    for (let i = 0; i < P; i++) {
      const p = this.maps[i]!.place, u = tpsU(Math.hypot(x - p.x, z - p.y) / 1000);
      ox += u * this.sx[i]!;
      oy += u * this.sy[i]!;
    }
    const kx = x / 1000, ky = z / 1000;
    return [ox + this.sx[P]! + this.sx[P + 1]! * kx + this.sx[P + 2]! * ky, oy + this.sy[P]! + this.sy[P + 1]! * kx + this.sy[P + 2]! * ky];
  }

  /** Places near a game point with their coast distance, nearest first (0 = on its land). */
  influences(x: number, z: number): Array<{ i: number; map: PlaceMap; d: number }> {
    const cand = this.maps
      .map((map, i) => ({ i, map, b: map.boxDistance(x - map.place.x, z - map.place.y) }))
      .sort((a, b) => a.b - b.b);
    let dmin = Infinity;
    const out: Array<{ i: number; map: PlaceMap; d: number }> = [];
    for (const { i, map, b } of cand) {
      if (b >= TAPER * dmin && b >= COAST_BAND_M) break; // the box is a lower bound: nothing further counts
      const d = map.coastDistance(x - map.place.x, z - map.place.y);
      if (d === 0) return [{ i, map, d }];
      out.push({ i, map, d });
      dmin = Math.min(dmin, d);
    }
    return out.filter((e) => e.d < TAPER * dmin || e.d < COAST_BAND_M).sort((a, b) => a.d - b.d);
  }

  /** Ocean layer, shifted by the offset spline. */
  sea(x: number, z: number): Real {
    const [ox, oy] = this.seaOffset(x, z);
    return oceanInv(x - ox, z - oy);
  }

  gameToReal(x: number, z: number): Real {
    const inf = this.influences(x, z);
    const near = inf[0]!;
    const own = (e: { map: PlaceMap }) => e.map.inverse(x - e.map.place.x, z - e.map.place.y);
    if (near.d === 0) return own(near);
    const sea = this.sea(x, z);
    // Gaps are ≥ 690 m, so at most one coast band covers a point.
    if (near.d >= COAST_BAND_M) return sea;
    const t = smooth(near.d / COAST_BAND_M), l = own(near);
    return { lat: l.lat + (sea.lat - l.lat) * t, lon: l.lon + (sea.lon - l.lon) * t };
  }

  realToGame(lat: number, lon: number): GamePoint {
    lon = ((lon % 360) + 360) % 360;
    // On a place's land: that place's map, exactly.
    for (const m of this.maps) {
      const [lx, ly] = m.forward(lat, lon);
      if (m.boxDistance(lx, ly) > 0) continue;
      if (m.coastDistance(lx, ly) === 0) return { x: m.place.x + lx, z: m.place.y + ly };
    }
    // Open sea: invert the blend, starting from the ocean layer plus the offset there.
    const [qx, qy] = oceanXY(lat, lon);
    let x = qx, z = qy;
    for (let it = 0; it < 8; it++) {
      const [ox, oy] = this.seaOffset(x, z);
      [x, z] = [qx + ox, qy + oy];
    }
    const h = 0.5;
    for (let it = 0; it < 40; it++) {
      const r = this.gameToReal(x, z);
      const ex = (r.lon - lon) * OKX, ey = -(r.lat - lat) * OKY; // ocean-layer metres
      if (ex * ex + ey * ey < 1e-6) break;
      const a = this.gameToReal(x + h, z), b = this.gameToReal(x, z + h);
      const j11 = ((a.lon - r.lon) * OKX) / h, j21 = (-(a.lat - r.lat) * OKY) / h;
      const j12 = ((b.lon - r.lon) * OKX) / h, j22 = (-(b.lat - r.lat) * OKY) / h;
      const det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-12) break;
      let sx = (j22 * ex - j12 * ey) / det, sy = (-j21 * ex + j11 * ey) / det;
      const len = Math.hypot(sx, sy);
      if (len > 300) [sx, sy] = [(sx * 300) / len, (sy * 300) / len];
      x -= sx;
      z -= sy;
    }
    return { x, z };
  }
}

/** Format for the HUD and chart: 1°52.3′N 157°24.1′W (input lon 0–360). */
export function formatLatLon({ lat, lon }: Real): string {
  const dm = (v: number) => {
    const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
    return `${d}°${m.toFixed(1).padStart(4, '0')}′`;
  };
  const e = lon > 180 ? lon - 360 : lon;
  return `${dm(lat)}${lat >= 0 ? 'N' : 'S'} ${dm(e)}${e >= 0 ? 'E' : 'W'}`;
}
