import { describe, expect, it } from 'vitest';
import type { BuildingRecord } from '../world/placeData';
import { fitRect, layoutBuilding, MODULES, storeyMetres } from './kitLayout';

const rect = (cx: number, cz: number, w: number, d: number, deg = 0): Array<[number, number]> => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => [cx + x! * c - z! * s, cz + x! * s + z! * c]);
};
const rec = (points: Array<[number, number]>, height: number, style: number, roof = 0): BuildingRecord => ({ points, height, style, roof, full: true });
const flat = { height: () => 2 };

describe('fitRect', () => {
  it('recovers a rotated rectangle', () => {
    const r = fitRect(rect(100, -40, 30, 12, 33));
    expect(r.cx).toBeCloseTo(100, 6);
    expect(r.cz).toBeCloseTo(-40, 6);
    expect(r.length).toBeCloseTo(30, 6);
    expect(r.width).toBeCloseTo(12, 6);
    expect(Math.abs(r.ux * Math.cos((33 * Math.PI) / 180) + r.uz * Math.sin((33 * Math.PI) / 180))).toBeCloseTo(1, 6);
  });
});

describe('layoutBuilding', () => {
  it('keeps storeys near real height (about 3–4.5 m)', () => {
    for (const t of Object.keys(MODULES)) {
      const m = storeyMetres(t);
      expect(m, t).toBeGreaterThan(2.9);
      expect(m, t).toBeLessThan(4.6);
    }
  });

  it('turns a long low terrace footprint into a row of houses along it', () => {
    const out = layoutBuilding(rec(rect(0, 0, 45, 11), 8, 3, 1), flat);
    expect(out.length).toBeGreaterThanOrEqual(8);
    expect(new Set(out.map((b) => b.type))).toEqual(new Set(['terrace']));
    const xs = out.map((b) => b.at[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(30);
    expect(out.every((b) => b.top === 'gable')).toBe(true);
  });

  it('builds a tall tower to its real height', () => {
    const [b] = layoutBuilding(rec(rect(0, 0, 40, 38), 180, 0), flat);
    expect(b!.type === 'tower' || b!.type === 'round').toBe(true);
    const m = MODULES[b!.type]!;
    const h = (m.ground + (b!.floors! - 1) * m.floor + m.top) * b!.scale! * b!.stretch!;
    expect(h).toBeGreaterThan(140);
    expect(h).toBeLessThan(220);
  });

  it('places modules inside the footprint, standing on the ground', () => {
    const fp = rect(500, 200, 60, 30, 70);
    for (const b of layoutBuilding(rec(fp, 18, 2), { height: (x) => x * 0.01 })) {
      expect(Math.hypot(b.at[0] - 500, b.at[2] - 200)).toBeLessThan(35);
      expect(b.at[1]).toBeLessThanOrEqual(b.at[0] * 0.01 + 1e-9);
    }
  });

  it('skips sheds and excluded landmark sites', () => {
    expect(layoutBuilding(rec(rect(0, 0, 4, 4), 3, 3), flat)).toEqual([]);
    expect(layoutBuilding(rec(rect(0, 0, 20, 20), 9, 2), { ...flat, exclude: [{ x: 0, z: 0, r: 50 }] })).toEqual([]);
  });

  it('is deterministic', () => {
    const r = rec(rect(12, 34, 25, 14, 10), 14, 2);
    expect(layoutBuilding(r, flat)).toEqual(layoutBuilding(r, flat));
  });
});
