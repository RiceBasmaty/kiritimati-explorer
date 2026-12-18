/**
 * Geometry for one terrain tile: an indexed node grid sampled from a PlaceTerrain, with
 * smooth normals and per-vertex data for the layered terrain material:
 *
 *   morph   (h2, step)    height of the next coarser detail here, and this tile's node spacing:
 *                         the vertex shader blends towards h2 with distance (no popping).
 *   ground  u8×4          sand, snow, moisture, baked ambient occlusion.
 *   shore   u8×4          shore gravel, mud, sea cliff, mountain (scree and rock allowed).
 *   paint   (road, track, |road|, |track|) signed distances across the nearest main road and
 *                         track, and the plain distances (metres, clamped). Signed is linear across
 *                         a road, so the painted edge stays crisp; the plain distance tells the
 *                         shader where a sign change is only the line between two roads.
 *
 * A skirt hangs from every edge so tiles of different detail never show a crack. Pure (no
 * three.js objects), so it runs in the terrain worker.
 */
import { type PlaceTerrain, Surface, type TerrainSample } from './PlaceTerrain';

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
  morph: Float32Array;
  ground: Uint8Array;
  shore: Uint8Array;
  paint: Float32Array;
  index: Uint16Array | Uint32Array;
  minH: number;
  maxH: number;
}

/** Triangles entirely below this are not drawn: the ocean shader shows deep water. */
export const CULL_BELOW = -11.5;
/** Paint distances are clamped here, keeping their sign (a sign change is a road edge). */
const PAINT_CLAMP = 40;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Every array a tile hands to the main thread (transferable buffers). */
export function tileBuffers(a: TileArrays): ArrayBuffer[] {
  return [a.positions, a.normals, a.morph, a.ground, a.shore, a.paint, a.index].map((v) => v.buffer as ArrayBuffer);
}

export function buildTile(t: PlaceTerrain, req: TileRequest): TileArrays {
  const { step } = req;
  const n = Math.round(req.size / step);
  const N = n + 1;
  // A margin of nodes around the tile: normals and occlusion see past the edge, so neighbours match.
  const M = Math.max(1, Math.min(5, Math.ceil(10 / step)));
  const W = N + 2 * M;
  const H = new Float32Array(W * W);
  const inner: TerrainSample[] = new Array<TerrainSample>(N * N);
  for (let j = 0; j < W; j++)
    for (let i = 0; i < W; i++) {
      const s = t.sample(req.x0 + (i - M) * step, req.y0 + (j - M) * step);
      H[j * W + i] = s.h;
      const ii = i - M, jj = j - M;
      if (ii >= 0 && jj >= 0 && ii < N && jj < N) inner[jj * N + ii] = s;
    }
  const at = (i: number, j: number): number => H[(j + M) * W + (i + M)]!;

  const V = N * N + 4 * n * 2;
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), morph = new Float32Array(V * 2);
  const ground = new Uint8Array(V * 4), shore = new Uint8Array(V * 4), paint = new Float32Array(V * 4);
  let minH = Infinity, maxH = -Infinity;
  const gi0 = Math.round(req.x0 / step), gj0 = Math.round(req.y0 / step);
  const clamp = (d: number): number => Math.max(-PAINT_CLAMP, Math.min(PAINT_CLAMP, d));

  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const v = j * N + i;
      const x = req.x0 + i * step, y = req.y0 + j * step;
      const s = inner[v]!;
      const h = s.h;
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
      pos.set([x, h, y], v * 3);
      // Smooth normal from central differences (y up, z south).
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step);
      const l = Math.hypot(dx, 1, dz);
      nor.set([-dx / l, 1 / l, -dz / l], v * 3);
      // Height of the next coarser grid (2·step) here, following its triangulation.
      const gi = gi0 + i, gj = gj0 + j;
      const oi = gi & 1, oj = gj & 1;
      let h2 = h;
      if (oi && !oj) h2 = (at(i - 1, j) + at(i + 1, j)) / 2;
      else if (!oi && oj) h2 = (at(i, j - 1) + at(i, j + 1)) / 2;
      else if (oi && oj) {
        const I = (gi - 1) / 2, J = (gj - 1) / 2;
        h2 = (((I + J) % 2) + 2) % 2 === 0 ? (at(i + 1, j - 1) + at(i - 1, j + 1)) / 2 : (at(i - 1, j - 1) + at(i + 1, j + 1)) / 2;
      }
      morph[v * 2] = h2;
      morph[v * 2 + 1] = step;
      // Ground layers.
      const sf = s.surface;
      const sea = sf === Surface.DeepSea || sf === Surface.Lagoon;
      const sand = sea || sf === Surface.Beach ? 1 : s.coast < 18 && h < 2.4 ? 0.6 * (1 - smooth(1.6, 2.4, h)) : 0;
      const snow = sea || s.water ? 0 : smooth(t.snowline - 10, t.snowline + 6, h);
      const moist = Math.min(1, Math.max(0, (1 - s.toWater / 140) * 0.7 + (1 - smooth(2, 12, h)) * 0.25 + (sf === Surface.Mud ? 0.3 : 0)));
      // Occlusion: how far the ground around sits above this node (a cavity), at about 10 m.
      let mean = 0;
      for (const [a, b] of [[M, 0], [-M, 0], [0, M], [0, -M], [M, M], [-M, M], [M, -M], [-M, -M]] as const) mean += at(i + a, j + b);
      mean /= 8;
      const ao = 1 - Math.min(0.45, Math.max(0, ((mean - h) / (M * step)) * 1.4));
      ground.set([sand * 255, snow * 255, moist * 255, ao * 255], v * 4);
      const gravel = sf === Surface.Gravel || sf === Surface.Lake || sf === Surface.River ? 1 : 0;
      const mud = sf === Surface.Mud ? 1 : 0;
      shore.set([gravel * 255, mud * 255, Math.min(1, s.cliff) * 255, Math.min(1, s.mountain / 50) * 255], v * 4);
      paint.set([clamp(s.road), clamp(s.track), Math.min(PAINT_CLAMP, Math.abs(s.road)), Math.min(PAINT_CLAMP, Math.abs(s.track))], v * 4);
    }

  // Triangles (diagonals alternate with global parity, so every detail agrees on its parent).
  const idx: number[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      if (Math.max(pos[a * 3 + 1]!, pos[b * 3 + 1]!, pos[c * 3 + 1]!, pos[d * 3 + 1]!) < CULL_BELOW) continue;
      if ((((gi0 + i + gj0 + j) % 2) + 2) % 2 === 0) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  // Skirts: each border edge gets a strip hanging down, wound both ways.
  const depth = Math.max(3, step * 0.75);
  let sv = N * N;
  const edge = (p: number, q: number): void => {
    const p2 = sv++, q2 = sv++;
    for (const [src, dst] of [[p, p2], [q, q2]] as const) {
      pos.set([pos[src * 3]!, pos[src * 3 + 1]! - depth, pos[src * 3 + 2]!], dst * 3);
      nor.set(nor.subarray(src * 3, src * 3 + 3), dst * 3);
      morph[dst * 2] = morph[src * 2]! - depth;
      morph[dst * 2 + 1] = step;
      ground.set(ground.subarray(src * 4, src * 4 + 4), dst * 4);
      shore.set(shore.subarray(src * 4, src * 4 + 4), dst * 4);
      paint.set(paint.subarray(src * 4, src * 4 + 4), dst * 4);
    }
    if (pos[p * 3 + 1]! < CULL_BELOW && pos[q * 3 + 1]! < CULL_BELOW) return;
    idx.push(p, q2, q, p, p2, q2, p, q, q2, p, q2, p2);
  };
  for (let i = 0; i < n; i++) {
    edge(i, i + 1);
    edge(n * N + i, n * N + i + 1);
    edge(i * N, (i + 1) * N);
    edge(i * N + n, (i + 1) * N + n);
  }
  const index = V < 65536 ? Uint16Array.from(idx) : Uint32Array.from(idx);
  return { positions: pos, normals: nor, morph, ground, shore, paint, index, minH, maxH };
}
