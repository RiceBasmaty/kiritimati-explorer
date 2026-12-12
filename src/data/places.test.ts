import { describe, expect, it } from 'vitest';
import { BOAT } from '../config';
import raw from './places.json';
import { parsePlaces, PLACES, unverifiedFacts, validatePlaces } from './places';

describe('places.json', () => {
  it('is valid', () => {
    expect(validatePlaces(raw)).toEqual([]);
  });

  it('starts in Sydney and ends at Kiritimati', () => {
    expect(PLACES[0]!.id).toBe('au');
    expect(PLACES[PLACES.length - 1]!.id).toBe('ki-kiritimati');
  });

  it('every leg takes 30–90 s at cruise speed', () => {
    for (let i = 1; i < PLACES.length; i++) {
      const a = PLACES[i - 1]!, b = PLACES[i]!;
      const seconds = Math.hypot(b.gamePos[0] - a.gamePos[0], b.gamePos[1] - a.gamePos[1]) / BOAT.CRUISE_SPEED;
      expect(seconds, `${a.id} → ${b.id}`).toBeGreaterThanOrEqual(30);
      expect(seconds, `${a.id} → ${b.id}`).toBeLessThanOrEqual(90);
    }
  });

  it('game positions preserve real-world east/north ordering between neighbours', () => {
    // A light sanity check on hand-placed coordinates: Kiritimati is east of Tarawa, etc.
    const byId = Object.fromEntries(PLACES.map((p) => [p.id, p]));
    expect(byId['ki-kiritimati']!.gamePos[0]).toBeGreaterThan(byId['ki']!.gamePos[0]);
    expect(byId['tv']!.gamePos[1]).toBeLessThan(byId['fj']!.gamePos[1]); // Tuvalu north of Fiji
    expect(byId['fj']!.gamePos[0]).toBeGreaterThan(byId['vu']!.gamePos[0]); // Fiji east of Vanuatu
  });

  it('strips the // VERIFY marker and tracks it', () => {
    const flagged = unverifiedFacts();
    expect(flagged.length).toBeGreaterThan(0);
    for (const f of flagged) expect(f.text.startsWith('//')).toBe(false);
  });

  it('rejects broken data with readable errors', () => {
    const broken = structuredClone(raw) as { places: Array<Record<string, unknown>> };
    broken.places[0]!['status'] = 'kingdom';
    broken.places[1]!['lon360'] = -10;
    broken.places[2]!['id'] = broken.places[0]!['id'];
    const errors = validatePlaces(broken);
    expect(errors.some((e) => e.includes('status'))).toBe(true);
    expect(errors.some((e) => e.includes('lon360'))).toBe(true);
    expect(errors.some((e) => e.includes('duplicate id'))).toBe(true);
    expect(() => parsePlaces(broken)).toThrow(/places.json is invalid/);
  });

  it.todo('every flag file exists in /public/flags (flags arrive in Phase 4)');
});
