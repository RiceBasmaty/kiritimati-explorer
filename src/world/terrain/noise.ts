/**
 * Deterministic 2D gradient noise and its sums, for terrain shape and ground
 * cover. Integer hashing only (no tables, no Math.random), so the worker, the
 * tests and the main thread always agree.
 *
 * Imports carry `.ts` extensions so vite.config.ts can load the terrain natively.
 */

function hash(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const GX = new Float32Array(16), GY = new Float32Array(16);
for (let k = 0; k < 16; k++) {
  GX[k] = Math.cos((k / 16) * Math.PI * 2);
  GY[k] = Math.sin((k / 16) * Math.PI * 2);
}

/** Gradient noise in about [−1, 1], feature size 1. */
export function noise2(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const g = (i: number, j: number, dx: number, dy: number): number => {
    const k = hash(xi + i, yi + j, seed) & 15;
    return GX[k]! * dx + GY[k]! * dy;
  };
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = g(0, 0, fx, fy), b = g(1, 0, fx - 1, fy), c = g(0, 1, fx, fy - 1), d = g(1, 1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.41;
}

/** Fractal sum, normalised to about [−1, 1]. */
export function fbm(x: number, y: number, octaves: number, seed = 0): number {
  let s = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    s += noise2(x * f + o * 17.3, y * f - o * 9.1, seed + o) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

/** Ridged fractal in [0, 1]: sharp crests (1) and rounded valleys. */
export function ridged(x: number, y: number, octaves: number, seed = 0): number {
  let s = 0, amp = 1, norm = 0, f = 1, weight = 1;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise2(x * f + o * 31.7, y * f + o * 7.9, seed + 101 + o));
    n *= n * weight;
    weight = Math.min(1, n * 1.6);
    s += n * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.07;
  }
  return s / norm;
}

/** Hash of a lattice point in [0, 1). */
export function hash01(i: number, j: number, seed = 0): number {
  return hash(i, j, seed) / 4294967296;
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
