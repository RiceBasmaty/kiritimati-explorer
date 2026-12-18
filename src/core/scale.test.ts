import { describe, expect, it } from 'vitest';
import boatManifest from '../packages/boat-for-game/boat/manifest.json';
import { BOAT } from '../config';
import { heightToStoreys, inRange, SCALE, storeysToHeight } from './scale';

describe('canonical scale (1 game unit = 1 m)', () => {
  it('the player boat (package v2) is a 8–10 m cruising yacht', () => {
    const size = boatManifest.models[0]!.size;
    expect(inRange(size.hullLength, SCALE.boatLength), `hull ${size.hullLength} m`).toBe(true);
    // Mast about 1–1.4 × hull length, as on small sloops; the collision circle spans the hull.
    expect(size.mastHeight / size.hullLength).toBeGreaterThan(1);
    expect(size.mastHeight / size.hullLength).toBeLessThan(1.4);
    expect(BOAT.RADIUS * 2).toBeLessThan(size.hullLength);
  });

  it('storeys round-trip', () => {
    for (let n = 1; n < 40; n++) expect(heightToStoreys(storeysToHeight(n))).toBe(n);
    expect(storeysToHeight(1)).toBeGreaterThan(SCALE.door);
  });
});
