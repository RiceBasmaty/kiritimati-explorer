import { describe, expect, it } from 'vitest';
import { DEG, wrapAngle } from '../core/math';
import { circleCollider, polygonCollider, resolveCircleAgainst } from './colliders';
import { deltaLon, distanceKm, formatLatLon, headingToVector, initialBearing, toLon180, toLon360, vectorToHeading } from './geo';
import { gerstnerDisplacement, waterHeight, WAVES } from './waves';
import { Wind } from './Wind';
import { WIND } from '../config';

describe('geo (0–360 longitudes)', () => {
  it('normalises longitudes', () => {
    expect(toLon360(-157.4)).toBeCloseTo(202.6);
    expect(toLon360(360)).toBe(0);
    expect(toLon180(202.6)).toBeCloseTo(-157.4);
  });

  it('takes the short way across the antimeridian', () => {
    expect(deltaLon(179, 181)).toBeCloseTo(2);
    expect(deltaLon(181, 179)).toBeCloseTo(-2);
    expect(deltaLon(10, 350)).toBeCloseTo(-20);
  });

  it('computes great-circle distances across the antimeridian', () => {
    const tuvalu = { lat: -8.52, lon360: 179.19 };
    const samoa = { lat: -13.83, lon360: toLon360(-171.76) };
    const d = distanceKm(tuvalu, samoa);
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1300); // not ~39,000 km the long way round
  });

  it('Sydney → Kiritimati is roughly 6,000+ km, bearing north-east', () => {
    const syd = { lat: -33.86, lon360: 151.21 };
    const kir = { lat: 1.87, lon360: 202.6 };
    expect(distanceKm(syd, kir)).toBeGreaterThan(6000);
    expect(distanceKm(syd, kir)).toBeLessThan(7000);
    const b = initialBearing(syd, kir);
    expect(b).toBeGreaterThan(30);
    expect(b).toBeLessThan(70);
  });

  it('formats coordinates', () => {
    expect(formatLatLon({ lat: 1.87, lon360: 202.6 })).toBe('1.87° N, 157.40° W');
  });

  it('heading convention round-trips (0 = north/-z, clockwise)', () => {
    const east = headingToVector(90 * DEG);
    expect(east.x).toBeCloseTo(1);
    expect(east.z).toBeCloseTo(0);
    expect(headingToVector(0).z).toBeCloseTo(-1);
    for (const h of [0.3, 1.7, -2.4]) {
      const v = headingToVector(h);
      expect(wrapAngle(vectorToHeading(v.x, v.z) - h)).toBeCloseTo(0);
    }
  });
});

describe('waves', () => {
  it('keeps total steepness below 1 (no looping crests)', () => {
    expect(WAVES.reduce((s, w) => s + w.steepness, 0)).toBeLessThan(1);
  });

  it('waterHeight inverts the horizontal displacement', () => {
    const t = 12.3;
    // Take an undisturbed point, displace it, then query at the displaced position.
    const d = gerstnerDisplacement(40, -25, t, 4, 1);
    const h = waterHeight(40 + d.x, -25 + d.z, t, 4, 1);
    expect(Math.abs(h - d.y)).toBeLessThan(0.02);
  });

  it('flattens with amplitude scale 0', () => {
    expect(waterHeight(10, 10, 5, 4, 0)).toBe(0);
  });
});

describe('wind', () => {
  const wind = new Wind();

  it('blows from the south-east in the south and north-east in the north', () => {
    const south = wind.sample(0, 0, 0);
    const north = wind.sample(0, 0, WIND.EQUATOR_Z - 2000);
    const deg = (r: number) => r / DEG;
    expect(deg(south.from)).toBeGreaterThan(WIND.SOUTH_FROM_DEG - WIND.VARIATION_DEG - 1);
    expect(deg(south.from)).toBeLessThan(WIND.SOUTH_FROM_DEG + WIND.VARIATION_DEG + 1);
    expect(deg(north.from)).toBeLessThan(WIND.NORTH_FROM_DEG + WIND.VARIATION_DEG + 1);
  });

  it('always has an easterly component (air moves west)', () => {
    for (let t = 0; t < 600; t += 7) {
      for (const z of [0, -1500, -3000]) expect(wind.sample(t, 0, z).dirX).toBeLessThan(0);
    }
  });

  it('is deterministic', () => {
    expect(wind.sample(42, 10, 20)).toEqual(wind.sample(42, 10, 20));
  });

  it('strength stays in a sensible band', () => {
    for (let t = 0; t < 600; t += 3) {
      const s = wind.sample(t).strength;
      expect(s).toBeGreaterThan(0.6);
      expect(s).toBeLessThan(1.4);
    }
  });
});

describe('colliders', () => {
  it('circle pushes outward', () => {
    const hit = resolveCircleAgainst(circleCollider(0, 0, 10), 11, 0, 2);
    expect(hit?.nx).toBeCloseTo(1);
    expect(hit?.depth).toBeCloseTo(1);
    expect(resolveCircleAgainst(circleCollider(0, 0, 10), 13, 0, 2)).toBeNull();
  });

  it('concave polygon: pushes out of the nearest edge, ignores the notch', () => {
    // U shape opening north (-z).
    const u = polygonCollider([[0, 0], [30, 0], [30, -30], [20, -30], [20, -10], [10, -10], [10, -30], [0, -30]]);
    expect(resolveCircleAgainst(u, 15, -25, 2)).toBeNull(); // inside the notch = water
    const hit = resolveCircleAgainst(u, 5, -28, 2); // inside left arm near its tip
    expect(hit).not.toBeNull();
    expect(hit!.nz).toBeLessThan(0); // pushed out through the north end
  });
});

describe('wave LOD', () => {
  it('keeps full detail near the focus and removes short waves far away', async () => {
    const { waveLod, WAVE_CONSTANTS } = await import('./waves');
    const shortest = WAVE_CONSTANTS[WAVE_CONSTANTS.length - 1]!;
    expect(waveLod(shortest.k, 10)).toBe(1);
    expect(waveLod(shortest.k, 500)).toBe(0);
  });
});
