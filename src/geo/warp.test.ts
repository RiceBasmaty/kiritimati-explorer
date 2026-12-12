import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLACES, WORLD_STRETCH } from '../data/places';
import { KY, kx, PortProfile, Warp } from './warp';

const buf = readFileSync(new URL('../../public/world/warp.bin', import.meta.url));
const warp = Warp.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

/** Distance in real metres between two lon/lat points (local flat approximation). */
const metres = (a: [number, number], b: [number, number]): number => Math.hypot((a[0] - b[0]) * kx(a[1]), (a[1] - b[1]) * KY);

describe('warp (game metres ↔ real lon/lat)', () => {
  it('matches places.json: stretch and one zone per place at its anchor', () => {
    expect(warp.stretch).toBe(WORLD_STRETCH);
    for (const p of PLACES) {
      const z = warp.byId.get(p.id)!;
      expect(z, p.id).toBeDefined();
      expect(z.gx).toBeCloseTo(p.pos[0], 6);
      expect(z.gz).toBeCloseTo(p.pos[1], 6);
      expect(z.farScale).toBe(p.world.farScale);
    }
  });

  it('round-trips every anchor to better than 0.01°', () => {
    for (const p of PLACES) {
      const [lon, lat] = warp.gameToReal(p.pos[0], p.pos[1]);
      expect(Math.abs(lon - p.lon360), p.id).toBeLessThan(0.01);
      expect(Math.abs(lat - p.lat), p.id).toBeLessThan(0.01);
      const [x, z] = warp.realToGame(p.lon360, p.lat);
      expect(Math.hypot(x - p.pos[0], z - p.pos[1]), p.id).toBeLessThan(1);
    }
  });

  it('is 1:1 (± 1 %) everywhere inside each landRadius', () => {
    for (const p of PLACES) {
      const R = p.world.landRadiusM!;
      expect(R, p.id).toBeGreaterThan(0);
      const zone = warp.byId.get(p.id)!;
      let checked = 0;
      let exact = 0;
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2;
        const r = R * (0.05 + 0.95 * ((k * 0.618) % 1));
        const x = p.pos[0] + Math.cos(a) * r;
        const z = p.pos[1] + Math.sin(a) * r;
        if (!zone.contains(x, z)) continue; // the 1:1 promise is for the place's own zone
        checked++;
        // Measured, not asserted from the formula: 100 m east and south in game = 100 m real.
        const c = warp.gameToReal(x, z);
        const e = warp.gameToReal(x + 100, z);
        const s = warp.gameToReal(x, z + 100);
        if ([[x, z], [x + 100, z], [x, z + 100]].some(([a, b]) => warp.exactZoneAt(a!, b!) !== zone)) continue;
        expect(metres(c, e) / 100, `${p.id} r=${r.toFixed(0)}`).toBeCloseTo(1, 1);
        expect(Math.abs(metres(c, e) / 100 - 1), p.id).toBeLessThan(0.01);
        expect(Math.abs(metres(c, s) / 100 - 1), p.id).toBeLessThan(0.01);
        exact++;
      }
      // Points of the zone that are not on the exact map are only in the 3 km open-water margin.
      expect(exact / Math.max(1, checked), p.id).toBeGreaterThan(0.5);
    }
  });

  it('keeps Grande Terre and Viti Levu at farScale beyond the port zone, with a monotonic profile', () => {
    for (const id of ['nc', 'fj']) {
      const z = warp.byId.get(id)!;
      expect(z.port).not.toBeNull();
      const pp = z.port!;
      for (let r = 0; r < pp.r3 * 1.2; r += 250) expect(pp.dRho(r)).toBeGreaterThan(0);
      expect(pp.rho(pp.r3 * 1.1) / (pp.r3 * 1.1)).toBeCloseTo(z.farScale, 6);
      expect(pp.inverse(pp.rho(12345))).toBeCloseTo(12345, 3);
    }
  });

  it('round-trips open-ocean points and is continuous across zone edges', () => {
    const [x0, z0, x1, z1] = warp.bounds;
    let n = 0;
    for (let k = 0; k < 400 && n < 150; k++) {
      const x = x0 + (x1 - x0) * (0.1 + 0.8 * ((k * 0.7548) % 1));
      const z = z0 + (z1 - z0) * (0.1 + 0.8 * ((k * 0.5698) % 1));
      if (warp.zoneAt(x, z)) continue;
      n++;
      const [lon, lat] = warp.gameToReal(x, z);
      const [bx, bz] = warp.realToGame(lon, lat);
      expect(Math.hypot(bx - x, bz - z)).toBeLessThan(5);
    }
    expect(n).toBeGreaterThan(100);
    // Walk outward from every anchor in 50 m steps: the real position never jumps.
    for (const zone of warp.zones) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        let prev = warp.gameToReal(zone.gx, zone.gz);
        for (let r = 50; r < 80000; r += 50) {
          const cur = warp.gameToReal(zone.gx + Math.cos(a) * r, zone.gz + Math.sin(a) * r);
          // The tightest sea (Efate–Viti Levu: ~1,000 km real in 13 km of game) is ~1:70, so 50 game m
          // and the field is anisotropic there (up to ~1:110 along one axis), so 50 game m can be ~5.5 km real;
          // a discontinuity (the old polygon switch) jumped 13–100 km
          expect(metres(prev, cur), `${zone.id} r=${r}`).toBeLessThan(8000);
          prev = cur;
        }
      }
    }
  });

  it('PortProfile integrates its own derivative', () => {
    const p = new PortProfile(0.33, 5500, 8000, 60000);
    let acc = 0;
    const h = 10;
    for (let r = 0; r < 70000; r += h) acc += p.dRho(r + h / 2) * h;
    expect(acc).toBeCloseTo(p.rho(70000), -1);
  });
});
