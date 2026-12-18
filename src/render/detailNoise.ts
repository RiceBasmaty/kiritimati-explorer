/**
 * The terrain detail noise as plain data (no three.js), so the scatter worker can read the
 * same patches the terrain shader paints: plants then match the ground under them.
 * Channels: r grain, g streaks, b pebbles, a blotches; tileable, 256 × 256.
 */
export const DETAIL_SIZE = 256;

let cached: Uint8Array | null = null;

/** The RGBA bytes (generated once, deterministic). */
export function detailData(): Uint8Array {
  return (cached ??= generate());
}

/**
 * Bilinear, repeating lookup like the GPU's (texture coordinates, 0..1 per tile), 0..1 per
 * channel, into `out` (r, g, b, a).
 */
export function detailAt(u: number, v: number, out: [number, number, number, number]): [number, number, number, number] {
  const d = detailData();
  const S = DETAIL_SIZE;
  const x = u * S - 0.5, y = v * S - 0.5;
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const i0 = ((xi % S) + S) % S, j0 = ((yi % S) + S) % S, i1 = (i0 + 1) % S, j1 = (j0 + 1) % S;
  for (let c = 0; c < 4; c++) {
    const a = d[(j0 * S + i0) * 4 + c]!, b = d[(j0 * S + i1) * 4 + c]!, e = d[(j1 * S + i0) * 4 + c]!, f = d[(j1 * S + i1) * 4 + c]!;
    out[c] = ((a + (b - a) * fx) * (1 - fy) + (e + (f - e) * fx) * fy) / 255;
  }
  return out;
}

function generate(): Uint8Array {
  const S = DETAIL_SIZE;
  const data = new Uint8Array(S * S * 4);
  let seed = 1234567;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const lattice = (period: number): Float32Array => Float32Array.from({ length: period * period }, rnd);
  const value = (L: Float32Array, period: number, x: number, y: number): number => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const g = (i: number, j: number): number => L[(((j % period) + period) % period) * period + (((i % period) + period) % period)]!;
    const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), d = g(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (periods: number[], x: number, y: number): number => {
    let s = 0, w = 0, amp = 1;
    for (const per of periods) {
      const L = lattices.get(per)!;
      s += value(L, per, (x / S) * per, (y / S) * per) * amp;
      w += amp;
      amp *= 0.5;
    }
    return s / w;
  };
  const lattices = new Map<number, Float32Array>();
  for (const per of [4, 8, 16, 32, 64, 128]) lattices.set(per, lattice(per));
  const streak = lattice(64);
  // Pebbles: jittered cell points, distance to the nearest.
  const C = 24, pts: Array<[number, number]> = [];
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) pts.push([((i + rnd()) / C) * S, ((j + rnd()) / C) * S]);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const r = fbm([32, 64, 128], x, y);
      const g = value(streak, 64, (x / S) * 64, (y / S) * 8) * 0.6 + value(streak, 64, (x / S) * 64 + 7, (y / S) * 16) * 0.4;
      const ci = Math.floor((x / S) * C), cj = Math.floor((y / S) * C);
      let best = Infinity;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = (ci + di + C) % C, jj = (cj + dj + C) % C;
          const [px, py] = pts[jj * C + ii]!;
          let dx = Math.abs(px - x), dy = Math.abs(py - y);
          dx = Math.min(dx, S - dx);
          dy = Math.min(dy, S - dy);
          best = Math.min(best, Math.hypot(dx, dy));
        }
      const b = Math.min(1, best / ((S / C) * 0.75));
      const a = fbm([4, 8, 16], x, y);
      data.set([r * 255, g * 255, (1 - b) * 255, a * 255], (y * S + x) * 4);
    }
  return data;
}
