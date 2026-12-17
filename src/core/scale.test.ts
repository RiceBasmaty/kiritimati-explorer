import { describe, expect, it } from 'vitest';
import { BOAT_VISUAL_SCALE, MAST_HEIGHT, STATIONS } from '../boat/BoatModel';
import { BOAT } from '../config';
import { heightToStoreys, inRange, SCALE, storeysToHeight } from './scale';

describe('canonical scale (1 game unit = 1 m)', () => {
  it('the player boat is a 8–10 m cruising yacht', () => {
    const loa = (STATIONS[STATIONS.length - 1]![0] - STATIONS[0]![0]) * BOAT_VISUAL_SCALE;
    expect(inRange(loa, SCALE.boatLength), `LOA ${loa.toFixed(2)} m`).toBe(true);
    // Mast about 1.1–1.3 × LOA, as on small sloops; the collision circle spans the hull.
    expect(MAST_HEIGHT * BOAT_VISUAL_SCALE / loa).toBeGreaterThan(1);
    expect(MAST_HEIGHT * BOAT_VISUAL_SCALE / loa).toBeLessThan(1.4);
    expect(BOAT.RADIUS * 2).toBeLessThan(loa);
  });

  it('storeys round-trip', () => {
    for (let n = 1; n < 40; n++) expect(heightToStoreys(storeysToHeight(n))).toBe(n);
    expect(storeysToHeight(1)).toBeGreaterThan(SCALE.door);
  });
});
