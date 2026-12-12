import { describe, expect, it } from 'vitest';
import { PLACES } from '../data/places';
import { ChartGeo } from './chartGeo';

describe('ChartGeo', () => {
  const geo = new ChartGeo(PLACES.map((p) => ({ x: p.gamePos[0], z: p.gamePos[1], lon360: p.lon360, lat: p.lat })));

  it('round-trips world ↔ lon/lat', () => {
    const { lon360, lat } = geo.toLonLat(123.4, -567.8);
    const [x, z] = geo.toWorld(lon360, lat);
    expect(x).toBeCloseTo(123.4, 6);
    expect(z).toBeCloseTo(-567.8, 6);
  });

  it('puts north up and east right', () => {
    const o = geo.toLonLat(0, 0);
    expect(geo.toLonLat(0, -100).lat).toBeGreaterThan(o.lat);
    expect(geo.toLonLat(100, 0).lon360).toBeGreaterThan(o.lon360);
  });

  it('is exact at every place and continuous near it', () => {
    for (const p of PLACES) {
      const g = geo.toLonLat(p.gamePos[0], p.gamePos[1]);
      expect(g.lat).toBeCloseTo(p.lat, 9);
      expect(g.lon360).toBeCloseTo(p.lon360, 9);
      const n = geo.toLonLat(p.gamePos[0] + 0.01, p.gamePos[1]);
      expect(Math.abs(n.lon360 - g.lon360)).toBeLessThan(0.01);
    }
  });

  it('inverts places and points between them', () => {
    for (const p of PLACES) {
      const [x, z] = geo.toWorld(p.lon360, p.lat);
      expect(Math.hypot(x - p.gamePos[0], z - p.gamePos[1])).toBeLessThan(0.05);
    }
    for (const [x0, z0] of [[300, -600], [1500, -2500], [2000, -1000]] as const) {
      const g = geo.toLonLat(x0, z0);
      const [x, z] = geo.toWorld(g.lon360, g.lat);
      expect(Math.hypot(x - x0, z - z0)).toBeLessThan(0.05);
    }
  });
});
