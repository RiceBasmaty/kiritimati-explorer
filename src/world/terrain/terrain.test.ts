import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RawWorld } from '../data/format';
import { splitWorld } from '../data/split';
import { inPolygon } from '../geom';
import { EdgeIndex } from './EdgeIndex';
import { MAX_ROAD_GRADE, PlaceTerrain, Surface } from './PlaceTerrain';
import { slopeGrid, slopeStats } from './slopeStats';

const world = JSON.parse(readFileSync(new URL('../../../docs/world/world.json', import.meta.url), 'utf8')) as RawWorld;
const { index, files } = splitWorld(world, 'test');
const terrain = (id: string): PlaceTerrain => new PlaceTerrain({ ...index.places.find((p) => p.id === id)!, file: '' }, files.get(id)!);
const nz = terrain('nz'), norfolk = terrain('norfolk'), tarawa = terrain('tarawa');
const stop = (t: PlaceTerrain, name: string) => t.header.stops.find((s) => s.name === name)!;
const southIsland = nz.file.land.find((p) => inPolygon(stop(nz, 'Christchurch').x, stop(nz, 'Christchurch').y, p))!;

describe('EdgeIndex', () => {
  const sq = [[0, 0, 100, 0, 100, 100, 0, 100], [40, 40, 60, 40, 60, 60, 40, 60]];
  const ix = new EdgeIndex(sq, 16);
  it('tells inside from outside, holes included', () => {
    expect(ix.inside(10, 10)).toBe(true);
    expect(ix.inside(50, 50)).toBe(false);
    expect(ix.inside(-5, 50)).toBe(false);
    expect(ix.inside(150, 50)).toBe(false);
  });
  it('measures distance to the nearest edge', () => {
    expect(ix.dist(10, 50)).toBeCloseTo(10);
    expect(ix.dist(50, 50)).toBeCloseTo(10);
    expect(ix.dist(-30, 50)).toBeCloseTo(30);
    expect(ix.dist(500, 50, 100)).toBe(100);
  });
  it('agrees with the plain polygon test on a real coast', () => {
    const land = nz.file.land;
    for (let k = 0; k < 2000; k++) {
      const x = -2400 + ((k * 7919) % 4800), y = -3300 + ((k * 104729) % 6700);
      expect(nz.coast.inside(x, y)).toBe(land.some((p) => inPolygon(x, y, p)));
    }
  });
});

describe('placeholder terrain (MAP-SPEC v2)', () => {
  it('puts every stop centre of the three test places on dry land, except Lake Tekapo', () => {
    for (const t of [nz, norfolk, tarawa])
      for (const s of t.header.stops) {
        const smp = t.sample(s.x, s.y);
        if (s.name === 'Lake Tekapo') expect(smp.lake).toBeDefined(); // centre is in the lake: reported to the map chat
        else expect(smp.h, `${t.header.id}/${s.name}`).toBeGreaterThan(0);
      }
  });

  it('reaches each peak height', () => {
    for (const k of nz.file.peaks) expect(nz.height(k.x, k.y)).toBeGreaterThan(k.gameM - 0.5);
  });

  it('keeps every main road under 12% and above the water', () => {
    for (const t of [nz, norfolk, tarawa])
      for (const r of t.file.roads.filter((r) => r.main)) {
        let prev: number | null = null, worst = 0, low = Infinity;
        const l = r.line;
        for (let i = 2; i < l.length; i += 2) {
          const ax = l[i - 2]!, ay = l[i - 1]!, bx = l[i]!, by = l[i + 1]!;
          const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
          for (let s = i === 2 ? 0 : 1; s <= n; s++) {
            const h = t.height(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n);
            if (prev !== null) worst = Math.max(worst, Math.abs(h - prev) / (Math.hypot(bx - ax, by - ay) / n));
            prev = h;
            low = Math.min(low, h);
          }
        }
        expect(worst, t.header.id).toBeLessThan(MAX_ROAD_GRADE + 0.01);
        expect(low, t.header.id).toBeGreaterThan(0.5);
      }
  });

  it('gives Tarawa a lagoon and low atoll land', () => {
    let lagoon = 0, maxH = 0;
    for (let k = 0; k < 4000; k++) {
      const x = -440 + ((k * 7919) % 880), y = -554 + ((k * 104729) % 1108);
      const s = tarawa.sample(x, y);
      if (s.surface === Surface.Lagoon) lagoon++;
      if (s.coast > 0) maxH = Math.max(maxH, s.h);
    }
    expect(lagoon).toBeGreaterThan(100);
    expect(maxH).toBeLessThan(3);
  });
});

describe('off-road acceptance (MAP-SPEC v2): slope map', () => {
  it('NZ South Island: ≥ 70% walkable or drivable, all of it connected', () => {
    const s = slopeStats(slopeGrid(nz, southIsland, 8));
    console.log('South Island', s);
    expect(s.walkable).toBeGreaterThanOrEqual(0.7);
    expect(s.connected).toBeGreaterThan(0.99);
  });
  it('Norfolk: ≥ 70% walkable or drivable, all of it connected', () => {
    const main = norfolk.file.land.reduce((a, b) => (a[0]!.length > b[0]!.length ? a : b));
    const s = slopeStats(slopeGrid(norfolk, main, 2));
    console.log('Norfolk', s);
    expect(s.walkable).toBeGreaterThanOrEqual(0.7);
    expect(s.connected).toBeGreaterThan(0.99);
  });
});
