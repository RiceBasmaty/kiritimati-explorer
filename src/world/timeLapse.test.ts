import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BOAT } from '../config';
import { PLACES } from '../data/places';
import { Warp } from '../geo/warp';
import { curve, ShoreField, TimeLapse, TIME_LAPSE_CAP } from './timeLapse';

const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const warp = Warp.parse(ab(readFileSync(new URL('../../public/world/warp.bin', import.meta.url))));
const shore = ShoreField.parse(ab(gunzipSync(readFileSync(new URL('../../public/world/shore.ppz', import.meta.url)))));
const lapse = new TimeLapse(shore, PLACES, (id, lon, lat) => warp.byId.get(id)!.realToGame(lon, lat));
const au = warp.byId.get('au')!;

/** Sail a polyline (lon/lat) at cruise speed; returns elapsed seconds and the multipliers seen. */
function sail(route: Array<[number, number]>, speed = BOAT.CRUISE_SPEED): { seconds: number; samples: Array<{ s: number; m: number }> } {
  const pts = route.map(([lon, lat]) => au.realToGame(lon, lat));
  const dt = 1 / 60;
  let t = 0, along = 0;
  const samples: Array<{ s: number; m: number }> = [];
  for (let k = 1; k < pts.length; k++) {
    const [ax, az] = pts[k - 1]!, [bx, bz] = pts[k]!;
    const L = Math.hypot(bx - ax, bz - az);
    let s = 0;
    while (s < L) {
      const x = ax + ((bx - ax) * s) / L, z = az + ((bz - az) * s) / L;
      const m = lapse.at(x, z);
      if (Math.round(t * 60) % 600 === 0) samples.push({ s: along + s, m });
      s += speed * m * dt;
      t += dt;
    }
    along += L;
  }
  return { seconds: t, samples };
}

describe('time-lapse', () => {
  it('curve: 1 near shore, quadratic offshore, capped', () => {
    expect(curve(0, 1000, 3)).toBe(1);
    expect(curve(1000, 1000, 3)).toBe(1);
    expect(curve(3000, 1000, 3)).toBeCloseTo(13);
    expect(curve(1e6, 1000, 3)).toBe(TIME_LAPSE_CAP);
  });

  it('is 1× at the Sydney landmarks', () => {
    for (const id of ['opera-house', 'harbour-bridge', 'fort-denison', 'hornby-light', 'circular-quay']) {
      const z = lapse.caps.find((c) => c.id === `au:${id}`)!;
      expect(lapse.at(z.x, z.z), id).toBeCloseTo(1, 5);
    }
  });

  it('Circular Quay to the Heads takes 5–6 minutes at cruise', () => {
    // Down the harbour channel: Sydney Cove, Bennelong Point, Fort Denison, Bradleys Head, Obelisk Bay, the Heads.
    const route: Array<[number, number]> = [
      [151.2108, -33.8592],
      [151.2125, -33.8540],
      [151.2256, -33.8520],
      [151.2450, -33.8545],
      [151.2610, -33.8480],
      [151.2760, -33.8380],
      [151.2985, -33.8275],
    ];
    const { seconds } = sail(route);
    console.info(`Circular Quay → Heads: ${seconds.toFixed(0)} s`);
    expect(seconds).toBeGreaterThan(300);
    expect(seconds).toBeLessThan(360);
  });

  it('is continuous (no jumps) on a line across the open sea', () => {
    const nf = PLACES.find((p) => p.id === 'nf')!.pos, au0 = PLACES[0]!.pos;
    // 2 m steps (a physics step at full speed and the harbour floor is ≈ 1 m).
    const n = Math.ceil(Math.hypot(nf[0] - au0[0], nf[1] - au0[1]) / 2);
    let prev = lapse.at(au0[0], au0[1]);
    for (let i = 1, t = 1 / n; i <= n; i++, t = i / n) {
      const m = lapse.at(au0[0] + (nf[0] - au0[0]) * t, au0[1] + (nf[1] - au0[1]) * t);
      expect(Math.abs(m - prev) / Math.max(1, prev), `t=${t.toFixed(3)}`).toBeLessThan(0.12);
      prev = m;
    }
  });

  it('crosses Sydney → Norfolk in a few minutes of cruise', () => {
    const a = PLACES[0]!.pos, b = PLACES.find((p) => p.id === 'nf')!.pos;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let s = 0, t = 0;
    while (s < L) {
      const m = lapse.at(a[0] + ((b[0] - a[0]) * s) / L, a[1] + ((b[1] - a[1]) * s) / L);
      s += BOAT.CRUISE_SPEED * m * 0.1;
      t += 0.1;
    }
    expect(t / 60).toBeLessThan(20);
    expect(t / 60).toBeGreaterThan(2);
  });
});
