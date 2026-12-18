import { loadWorld } from './loadWorld';
import { describe, expect, it } from 'vitest';
import { lineDist } from '../geom';
import { splitWorld } from './split';
import { MIN_GAP_M, placeGap, roadsInWater, validateWorld } from './validate';

const { world, overrides } = loadWorld();
const findings = validateWorld(world, overrides.exceptions);
const byId = new Map(world.places.map((p) => [p.id, p]));

describe('world.json (MAP-SPEC v2)', () => {
  it('is version 2 with 46 places and 133 stops', () => {
    expect(world.meta.version).toBe(2);
    expect(world.places).toHaveLength(46);
    expect(world.places.reduce((n, p) => n + p.stops.length, 0)).toBe(133);
  });

  it('has no validation errors', () => {
    expect(findings.filter((f) => f.level === 'error')).toEqual([]);
  });

  it('has no warnings once world-overrides.json is applied', () => {
    // The two v2 warnings (Lake Tekapo stop in the lake, Antarctica size) are settled in the overrides.
    expect(findings.filter((f) => f.level === 'warning').map((f) => `${f.where}: ${f.message}`)).toEqual([]);
  });

  it('warns about the delivered world.json the way it did (the overrides really fix something)', () => {
    const raw = validateWorld(loadWorld().original).filter((f) => f.level === 'warning').map((f) => f.message);
    expect(raw).toContain('centre is in a lake');
  }, 30000);

  it('keeps every gap between places at least 690 m (acceptance test)', () => {
    let min = Infinity;
    for (let i = 0; i < world.places.length; i++)
      for (let j = i + 1; j < world.places.length; j++) min = Math.min(min, placeGap(world.places[i]!, world.places[j]!));
    expect(min).toBeGreaterThanOrEqual(MIN_GAP_M);
    expect(min).toBeLessThan(720); // Lifou–Tanna, 695 m: the check really measures something
  }, 30000);

  it('only crosses water on main roads where the map needs a causeway', () => {
    const wet = world.places.flatMap((p) => roadsInWater(p).map((r) => ({ id: p.id, ...r })));
    // Lakes Tekapo and Pukaki in NZ; Tarawa's islets. Each gap is short enough to bridge.
    for (const w of wet) expect(w.metres, `${w.id} road ${w.road}`).toBeLessThan(120);
  });
});

describe('split', () => {
  const { index, files } = splitWorld(world, 'test', overrides);

  it('writes one file per place and a header for each', () => {
    expect(files.size).toBe(46);
    expect(index.places.map((p) => p.id)).toEqual(world.places.map((p) => p.id));
  });

  it('marks the roads on every land test route as main roads', () => {
    for (const t of world.testRoutes.filter((r) => r.mode !== 'boat')) {
      let covered = 0, total = 0;
      for (let i = 1; i < t.path.length; i++) {
        const [ax, ay] = t.path[i - 1]!, [bx, by] = t.path[i]!;
        const d = Math.hypot(bx - ax, by - ay), n = Math.ceil(d / 4);
        for (let k = 0; k < n; k++) {
          const x = ax + ((bx - ax) * (k + 0.5)) / n, y = ay + ((by - ay) * (k + 0.5)) / n;
          total += d / n;
          const near = world.places.some((p) => files.get(p.id)!.roads.some((r) => r.main && lineDist(x - p.x, y - p.y, r.line) < 8));
          if (near) covered += d / n;
        }
      }
      expect(covered / total, t.id).toBeGreaterThan(0.99);
    }
  });

  it('keeps tracks as tracks', () => {
    const nz = files.get('nz')!;
    expect(nz.roads.some((r) => !r.main)).toBe(true);
    expect(byId.get('nz')!.roads).toHaveLength(nz.roads.length);
  });
});
