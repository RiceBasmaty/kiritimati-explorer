import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOAT_VISUAL_SCALE, MAST_HEIGHT, STATIONS } from '../boat/BoatModel';
import { BOAT } from '../config';
import { prototype, SPECIES_SCALE, type Species } from '../islands/vegetation';
import { heightToStoreys, inRange, SCALE, storeysToHeight } from './scale';

/** Height of a plant prototype (metres before the per-instance scale). */
function protoHeight(s: Species): number {
  const box = new THREE.Box3();
  for (const part of prototype(s)) {
    part.geometry.computeBoundingBox();
    box.union(part.geometry.boundingBox!);
  }
  return box.max.y - Math.max(0, box.min.y);
}

describe('canonical scale (1 game unit = 1 m)', () => {
  it('the player boat is a 8–10 m cruising yacht', () => {
    const loa = (STATIONS[STATIONS.length - 1]![0] - STATIONS[0]![0]) * BOAT_VISUAL_SCALE;
    expect(inRange(loa, SCALE.boatLength), `LOA ${loa.toFixed(2)} m`).toBe(true);
    // Mast about 1.1–1.3 × LOA, as on small sloops; the collision circle spans the hull.
    expect(MAST_HEIGHT * BOAT_VISUAL_SCALE / loa).toBeGreaterThan(1);
    expect(MAST_HEIGHT * BOAT_VISUAL_SCALE / loa).toBeLessThan(1.4);
    expect(BOAT.RADIUS * 2).toBeLessThan(loa);
  });

  it('palms and Norfolk pines reach their real heights', () => {
    // Instances vary 0.8–1.25 × the species scale.
    const palm = protoHeight('palm') * SPECIES_SCALE.palm;
    expect(inRange(palm * 0.8, SCALE.coconutPalm, 0.05), `palm ${palm.toFixed(1)} m`).toBe(true);
    expect(inRange(palm * 1.25, SCALE.coconutPalm, 0.05), `palm ${palm.toFixed(1)} m`).toBe(true);
    const low = protoHeight('palmLow') * SPECIES_SCALE.palmLow;
    expect(inRange(low, SCALE.coconutPalm, 0.1), `low palm ${low.toFixed(1)} m`).toBe(true);
    const pine = protoHeight('pine') * SPECIES_SCALE.pine;
    expect(inRange(pine, SCALE.norfolkPine, 0.1), `pine ${pine.toFixed(1)} m`).toBe(true);
  });

  it('storeys round-trip', () => {
    for (let n = 1; n < 40; n++) expect(heightToStoreys(storeysToHeight(n))).toBe(n);
    expect(storeysToHeight(1)).toBeGreaterThan(SCALE.door);
  });
});
