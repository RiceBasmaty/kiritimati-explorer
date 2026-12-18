import { describe, expect, it } from 'vitest';
import { paletteFor } from '../../palettes';
import { loadWorld } from '../data/loadWorld';
import { splitWorld } from '../data/split';
import { PlaceTerrain, Surface } from '../terrain/PlaceTerrain';
import { SCATTER, STRIDE } from './rules';
import { scatterCell } from './scatterCell';

const { world, overrides } = loadWorld();
const { index, files } = splitWorld(world, 'test', overrides);
const terrain = (id: string): PlaceTerrain => new PlaceTerrain({ ...index.places.find((p) => p.id === id)!, file: '' }, files.get(id)!);

describe('scatter', () => {
  const nz = terrain('nz');
  const pal = paletteFor(nz.header);
  const kinds = SCATTER[pal.name]!;
  // Around Christchurch and toward the Mackenzie: plains, roads, rivers and range flanks.
  const cells: Array<[number, number]> = [[0, 1408], [-768, 1664], [-640, 1792], [-1536, 2176]];

  it('is seeded: the same cell always grows the same', () => {
    const a = scatterCell(nz, pal, kinds, nz.header.stops, 'big', -768, 1664);
    const b = scatterCell(nz, pal, kinds, nz.header.stops, 'big', -768, 1664);
    expect(a.data.map((d) => [...d])).toEqual(b.data.map((d) => [...d]));
    expect(a.data.reduce((n, d) => n + d.length, 0)).toBeGreaterThan(0);
  });

  it('keeps trees and rocks off roads, tracks, water and stops', () => {
    for (const [x0, y0] of cells) {
      const c = scatterCell(nz, pal, kinds, nz.header.stops, 'big', x0, y0);
      c.kinds.forEach((id, i) => {
        const k = kinds.find((q) => q.id === id)!;
        const d = c.data[i]!;
        for (let j = 0; j < d.length; j += STRIDE) {
          const s = nz.sample(d[j]!, d[j + 1]!);
          expect(s.water, `${id} in water at ${d[j]},${d[j + 1]}`).toBeUndefined();
          expect(s.surface).not.toBe(Surface.Road);
          // The rule reads an 8 m grid; allow a metre of blending.
          expect(Math.abs(s.road)).toBeGreaterThan(4.9 + k.clear - 1);
          expect(Math.abs(s.track)).toBeGreaterThan(1.95 + k.clear - 1);
          for (const st of nz.header.stops) expect(Math.hypot(st.x - d[j]!, st.y - d[j + 1]!)).toBeGreaterThanOrEqual(k.stopClear);
        }
      });
    }
  });

  it('grows grass near the camera at about one clump per square metre on open pasture', () => {
    const c = scatterCell(nz, pal, kinds, nz.header.stops, 'grass', 0, 1408);
    const n = c.data[c.kinds.indexOf('grass')]!.length / STRIDE;
    expect(n / (32 * 32)).toBeGreaterThan(0.3);
    expect(n / (32 * 32)).toBeLessThan(1.6);
  });
});
