/**
 * Triangles for one terrain tile: a regular node grid sampled from a
 * PlaceTerrain, flat-shaded with one colour per triangle (the toon look), a
 * skirt on every edge so neighbouring tiles of different detail never show a
 * crack. Pure (no three.js objects), so it runs in the terrain worker.
 */
import { PALETTE } from '../../style/palette';
import { type PlaceTerrain, Surface } from './PlaceTerrain';

export interface TileRequest {
  /** Place-local square: corner and size in metres; node spacing. */
  x0: number;
  y0: number;
  size: number;
  step: number;
}

export interface TileArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** Node heights (row-major, (n+1)²) for quick checks; not needed for rendering. */
  minH: number;
  maxH: number;
}

/** Triangles entirely below this are not drawn: the ocean shader shows deep water. */
export const CULL_BELOW = -11.5;
const SKIRT = 3;

/** sRGB hex → linear RGB, as three.js does for vertex colours. */
function lin(hex: number): [number, number, number] {
  const c = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [c((hex >> 16) & 255), c((hex >> 8) & 255), c(hex & 255)];
}
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: [number, number, number], k: number): [number, number, number] => [a[0] * k, a[1] * k, a[2] * k];

const C = {
  sand: lin(PALETTE.sand),
  wetSand: scale(mix(lin(PALETTE.sand), lin(PALETTE.shallowWater), 0.15), 0.82),
  seabed: scale(mix(lin(PALETTE.sand), lin(PALETTE.shallowWater), 0.35), 0.7),
  grassL: lin(PALETTE.foliageLight),
  grassD: lin(PALETTE.foliageDark),
  rock: lin(PALETTE.rock),
  snow: lin(PALETTE.whitewash),
  road: scale(mix(lin(PALETTE.rock), lin(PALETTE.ink), 0.45), 0.95),
  track: scale(mix(lin(PALETTE.sand), lin(PALETTE.timber), 0.45), 0.9),
};

/** Slope (rise over run) above which grass gives way to rock: 35°. */
const ROCK_SLOPE = Math.tan((35 * Math.PI) / 180);
const SCREE_SLOPE = Math.tan((25 * Math.PI) / 180);

/** Smooth value noise in [0, 1] for colour variation (patches of about 40 m, with finer mottling). */
function lattice(i: number, j: number): number {
  const s = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = lattice(xi, yi), b = lattice(xi + 1, yi), c = lattice(xi, yi + 1), d = lattice(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function hash(x: number, y: number): number {
  return vnoise(x / 40, y / 40) * 0.7 + vnoise(x / 11 + 17, y / 11 + 5) * 0.3;
}

/** Colour of a triangle, from the surface at its first node, its height and slope. */
export function surfaceColour(surface: Surface, h: number, slope: number, x: number, y: number): [number, number, number] {
  const n = hash(x, y);
  switch (surface) {
    case Surface.Lake:
    case Surface.Lagoon:
    case Surface.DeepSea:
      return h < -0.15 ? C.seabed : C.wetSand;
    case Surface.Snow:
      return slope > ROCK_SLOPE * 1.3 ? C.rock : C.snow;
    case Surface.Beach:
      return h < 0.25 ? C.wetSand : scale(C.sand, 0.96 + n * 0.08);
    // Roads and tracks are drawn as ribbons on top (buildRibbons); the ground under them is plain.
    case Surface.Road:
    case Surface.Track:
    case Surface.Grass:
    case Surface.Rock:
    default: {
      if (slope > ROCK_SLOPE) return scale(C.rock, 0.9 + n * 0.15);
      const g = mix(C.grassL, C.grassD, Math.min(1, Math.max(0, (n - 0.35) * 1.6) * 0.6 + Math.min(0.4, h / 120)));
      if (slope > SCREE_SLOPE) return mix(g, C.rock, 0.45);
      return h < 1.8 ? mix(g, C.sand, 0.3) : g;
    }
  }
}

export function buildTile(t: PlaceTerrain, req: TileRequest): TileArrays {
  const n = Math.round(req.size / req.step);
  const N = n + 1;
  const H = new Float32Array(N * N);
  const S = new Uint8Array(N * N);
  let minH = Infinity, maxH = -Infinity;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const s = t.sample(req.x0 + i * req.step, req.y0 + j * req.step);
      H[j * N + i] = s.h;
      S[j * N + i] = s.surface;
      minH = Math.min(minH, s.h);
      maxH = Math.max(maxH, s.h);
    }
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  if (maxH < CULL_BELOW) return { positions: new Float32Array(0), normals: new Float32Array(0), colors: new Float32Array(0), minH, maxH };
  const X = (i: number): number => req.x0 + i * req.step;
  const tri = (a: number, b: number, c: number, colourNode: number): void => {
    const ai = a % N, aj = (a - ai) / N, bi = b % N, bj = (b - bi) / N, ci = c % N, cj = (c - ci) / N;
    const ah = H[a]!, bh = H[b]!, ch = H[c]!;
    if (ah < CULL_BELOW && bh < CULL_BELOW && ch < CULL_BELOW) return;
    const ax = X(ai), az = req.y0 + aj * req.step, bx = X(bi), bz = req.y0 + bj * req.step, cx = X(ci), cz = req.y0 + cj * req.step;
    const ux = bx - ax, uy = bh - ah, uz = bz - az, vx = cx - ax, vy = ch - ah, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (ny < 0) [nx, ny, nz] = [-nx, -ny, -nz];
    const len = Math.hypot(nx, ny, nz) || 1;
    const slope = Math.hypot(nx, nz) / Math.max(1e-6, Math.abs(ny));
    const k = surfaceColour(S[colourNode]! as Surface, (ah + bh + ch) / 3, slope, (ax + bx + cx) / 3, (az + bz + cz) / 3);
    pos.push(ax, ah, az, bx, bh, bz, cx, ch, cz);
    for (let q = 0; q < 3; q++) nor.push(nx / len, ny / len, nz / len), col.push(k[0], k[1], k[2]);
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      // Alternate the diagonal so ridges do not all run one way. Counter-clockwise seen from above (y up, z south).
      if ((i + j) % 2 === 0) {
        tri(a, c, b, a);
        tri(b, c, d, d);
      } else {
        tri(a, c, d, a);
        tri(a, d, b, b);
      }
    }
  // Skirts: hang every border edge down, both windings (seen from whichever side is open).
  const edge = (p: number, q: number): void => {
    const ph = H[p]!, qh = H[q]!;
    if (ph < CULL_BELOW && qh < CULL_BELOW) return;
    const pi = p % N, pj = (p - pi) / N, qi = q % N, qj = (q - qi) / N;
    const px = X(pi), pz = req.y0 + pj * req.step, qx = X(qi), qz = req.y0 + qj * req.step;
    const k = scale(surfaceColour(S[p]! as Surface, ph, 2, px, pz), 0.8);
    pos.push(px, ph, pz, qx, qh - SKIRT, qz, qx, qh, qz, px, ph, pz, px, ph - SKIRT, pz, qx, qh - SKIRT, qz);
    pos.push(px, ph, pz, qx, qh, qz, qx, qh - SKIRT, qz, px, ph, pz, qx, qh - SKIRT, qz, px, ph - SKIRT, pz);
    for (let r = 0; r < 12; r++) nor.push(0, 1, 0), col.push(k[0], k[1], k[2]);
  };
  for (let i = 0; i < n; i++) {
    edge(i, i + 1);
    edge(n * N + i, n * N + i + 1);
    edge(i * N, (i + 1) * N);
    edge(i * N + n, (i + 1) * N + n);
  }
  return { positions: Float32Array.from(pos), normals: Float32Array.from(nor), colors: Float32Array.from(col), minH, maxH };
}

/** Road and track ribbons, draped on the ground: one strip per road, in place-local metres. */
export interface RibbonArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
}

export const MAIN_ROAD_WIDTH = 7;
export const TRACK_WIDTH = 3.6;

export function buildRibbons(t: PlaceTerrain): RibbonArrays {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (const r of t.file.roads) {
    const half = (r.main ? MAIN_ROAD_WIDTH : TRACK_WIDTH) / 2;
    const k = r.main ? C.road : C.track;
    const l = r.line;
    // Resample every 3 m so the strip follows the ground.
    const pts: Array<[number, number]> = [];
    for (let i = 2; i < l.length; i += 2) {
      const ax = l[i - 2]!, ay = l[i - 1]!, bx = l[i]!, by = l[i + 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 3));
      for (let s = i === 2 ? 0 : 1; s <= n; s++) pts.push([ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n]);
    }
    let prevL: [number, number, number] | null = null, prevR: [number, number, number] | null = null;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i]!;
      const [px, py] = pts[Math.max(0, i - 1)]!, [nx, ny] = pts[Math.min(pts.length - 1, i + 1)]!;
      const dx = nx - px, dy = ny - py, len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * half, oy = (dx / len) * half;
      const lx = x + ox, ly = y + oy, rx = x - ox, ry = y - oy;
      // Tracks follow the land; ribbon heights come from the ground under each edge, lifted a little.
      const L: [number, number, number] = [lx, Math.max(t.height(lx, ly), r.main ? -1 : 0.05) + 0.06, ly];
      const R: [number, number, number] = [rx, Math.max(t.height(rx, ry), r.main ? -1 : 0.05) + 0.06, ry];
      if (prevL && prevR) {
        // Two triangles, wound upward (y up, z south).
        for (const [a, b, c] of [[prevL, L, prevR], [prevR, L, R]] as const) {
          const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
          for (const v of up ? [a, b, c] : [a, c, b]) pos.push(v[0], v[1], v[2]), nor.push(0, 1, 0), col.push(k[0], k[1], k[2]);
        }
      }
      prevL = L;
      prevR = R;
    }
  }
  return { positions: Float32Array.from(pos), normals: Float32Array.from(nor), colors: Float32Array.from(col) };
}
