import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COAST_BAND_M, STAND_INS, WorldCoords, formatLatLon, oceanXY } from './coords';
import type { RawWorld } from './data/format';
import { splitWorld } from './data/split';

const world = JSON.parse(readFileSync(new URL('../../docs/world/world.json', import.meta.url), 'utf8')) as RawWorld;
const { index } = splitWorld(world, 'test');
const coords = new WorldCoords(index.places);
const stops = index.places.flatMap((p) => p.stops.map((s) => ({ place: p, s })));

describe('coordinates (MAP-SPEC v2)', () => {
  it('puts every one of the 133 stops on its x, y', () => {
    expect(stops).toHaveLength(133);
    let worst = 0, where = '';
    for (const { place, s } of stops) {
      const g = coords.realToGame(s.lat, s.lon);
      const e = Math.hypot(g.x - (place.x + s.x), g.z - (place.y + s.y));
      if (e > worst) [worst, where] = [e, `${place.id}/${s.name}`];
    }
    // movedM is rounded to whole metres, so stops recorded as "0" may be up to half a metre off.
    expect(worst, where).toBeLessThan(1);
  });

  it('reads every stop back to its real position', () => {
    let worst = 0, where = '';
    for (const { place, s } of stops) {
      const r = coords.gameToReal(place.x + s.x, place.y + s.y);
      const realM = Math.hypot((r.lat - s.lat) * 111195, (r.lon - s.lon) * 111195 * Math.cos((s.lat * Math.PI) / 180));
      const e = realM / place.scale; // in game metres
      if (e > worst) [worst, where] = [e, `${place.id}/${s.name}`];
    }
    expect(worst, where).toBeLessThan(1);
  });

  it('derives the ocean layer exactly: realX, realY in world.json are 1:300 around 25°S 185°E', () => {
    for (const p of world.places) {
      const [x, y] = oceanXY(p.lat0, p.lon0);
      expect(Math.abs(x - p.realX), p.id).toBeLessThan(1);
      expect(Math.abs(y - p.realY), p.id).toBeLessThan(1);
    }
  });

  it('keeps longitudes in 0–360', () => {
    const [x0, y0, x1, y1] = index.bounds;
    for (let i = 0; i <= 10; i++)
      for (let j = 0; j <= 10; j++) {
        const r = coords.gameToReal(x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * j) / 10);
        expect(r.lon).toBeGreaterThanOrEqual(0);
        expect(r.lon).toBeLessThan(360);
      }
  });

  it('round-trips open sea', () => {
    // Places use their own scale, the ocean 1:300, so the two cannot meet everywhere. Sea next
    // to a big place can read as real land of that place (realToGame rightly sends those to the
    // land: skipped), and a few coastal points share a real position with sea elsewhere.
    const [x0, y0, x1, y1] = index.bounds;
    let tested = 0, good = 0;
    for (let i = 0; i <= 40; i++)
      for (let j = 0; j <= 40; j++) {
        const x = x0 + ((x1 - x0) * i) / 40, z = y0 + ((y1 - y0) * j) / 40;
        if (coords.influences(x, z)[0]!.d === 0) continue;
        const r = coords.gameToReal(x, z);
        const onLand = coords.maps.some((m) => {
          const [lx, ly] = m.forward(r.lat, r.lon);
          return m.boxDistance(lx, ly) === 0 && m.coastDistance(lx, ly) === 0;
        });
        if (onLand) continue;
        const g = coords.realToGame(r.lat, r.lon);
        if (Math.hypot(g.x - x, g.z - z) < 1) good++;
        tested++;
      }
    expect(tested).toBeGreaterThan(1200);
    expect(good / tested).toBeGreaterThan(0.97);
  }, 30_000);

  it('never folds, except in the Sydney stand-in ring (replaced by the Sydney package)', () => {
    for (const m of coords.maps) {
      const b = m.box, pad = COAST_BAND_M;
      const si = STAND_INS.find((q) => q.place === m.place.id);
      const quay = si && m.place.stops.find((s) => s.name === si.stop);
      for (let i = 0; i <= 80; i++)
        for (let j = 0; j <= 80; j++) {
          const x = b.x0 - pad + ((b.x1 - b.x0 + 2 * pad) * i) / 80, y = b.y0 - pad + ((b.y1 - b.y0 + 2 * pad) * j) / 80;
          const J = m.stretch(x, y);
          if (J > 0) continue;
          const rq = quay ? Math.hypot(x - quay.x, y - quay.y) : Infinity;
          expect(si && rq > si.rGame && rq < si.rGame + si.blend, `${m.place.id} folds at ${x.toFixed(0)},${y.toFixed(0)}`).toBe(true);
        }
    }
  });

  it('is continuous across coasts and between places', () => {
    // Walk the drawn line in 2 m steps. Real position can change fast (scales differ by up to
    // 50×, and the coast band squeezes the gap between a place's scale and the ocean's), so
    // every fast step is re-walked in 1 cm steps: a true jump stays big however fine the step.
    let jumps = 0;
    for (let i = 0; i + 1 < world.drawnLine.length; i++) {
      const [ax, ay] = world.drawnLine[i]!, [bx, by] = world.drawnLine[i + 1]!;
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 2);
      let prev = coords.gameToReal(ax, ay);
      for (let k = 1; k <= n; k++) {
        const r = coords.gameToReal(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
        // 2 game metres at the coarsest scale (Australia, 581.8) is ~0.0105°; a jump is far more.
        if (Math.hypot(r.lat - prev.lat, r.lon - prev.lon) > 0.03) {
          const t0 = (k - 1) / n, t1 = k / n;
          let p = prev;
          for (let f = 1; f <= 200; f++) {
            const t = t0 + ((t1 - t0) * f) / 200;
            const q = coords.gameToReal(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (Math.hypot(q.lat - p.lat, q.lon - p.lon) > 0.01) jumps++;
            p = q;
          }
        }
        prev = r;
      }
    }
    expect(jumps).toBe(0);
  }, 30_000);

  it('formats positions for the HUD', () => {
    expect(formatLatLon({ lat: 1.872, lon: 360 - 157.4 })).toBe('1°52.3′N 157°24.0′W');
    expect(formatLatLon({ lat: -33.86, lon: 151.21 })).toBe('33°51.6′S 151°12.6′E');
  });
});
