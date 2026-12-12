import { describe, expect, it } from 'vitest';
import { BOAT } from '../config';
import { DEG } from '../core/math';
import { circleCollider, polygonCollider } from '../world/colliders';
import type { WindSample } from '../world/Wind';
import { createBoatState, forwardSpeed, pointOfSail, sailEfficiency, stepBoat, targetSpeed, trueWindAngle } from './BoatPhysics';

/** Steady wind from the east. */
const EAST_WIND: WindSample = { from: 90 * DEG, strength: 1, dirX: -1, dirZ: 0 };

function simulate(seconds: number, heading: number, input = { steer: 0, sail: 1 }, wind = EAST_WIND) {
  const s = createBoatState({ heading, sail: 1 });
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) stepBoat(s, input, wind, dt);
  return s;
}

describe('sail polar', () => {
  it('is zero head to wind and best on a reach', () => {
    expect(sailEfficiency(0)).toBe(0);
    expect(sailEfficiency(90 * DEG)).toBeGreaterThan(0.95);
    expect(sailEfficiency(180 * DEG)).toBeLessThan(sailEfficiency(110 * DEG));
  });

  it('is symmetric for port and starboard tacks', () => {
    expect(sailEfficiency(-60 * DEG)).toBeCloseTo(sailEfficiency(60 * DEG));
  });

  it('classifies points of sail', () => {
    expect(pointOfSail(10 * DEG)).toBe('in irons');
    expect(pointOfSail(-45 * DEG)).toBe('close-hauled');
    expect(pointOfSail(90 * DEG)).toBe('beam reach');
    expect(pointOfSail(175 * DEG)).toBe('running');
  });

  it('true wind angle is signed by the side the wind comes over', () => {
    // Heading north, wind from the east: over the starboard side.
    expect(trueWindAngle(0, 90 * DEG)).toBeCloseTo(90 * DEG);
    expect(trueWindAngle(Math.PI, 90 * DEG)).toBeCloseTo(-90 * DEG);
  });
});

describe('stepBoat', () => {
  it('accelerates on a beam reach toward the target speed', () => {
    const s = simulate(20, 0); // north, wind abeam
    expect(forwardSpeed(s)).toBeGreaterThan(BOAT.MAX_SPEED * 0.9);
    expect(s.z).toBeLessThan(-100); // moved north (-z)
  });

  it('barely moves head to wind (in irons)', () => {
    const s = simulate(20, 90 * DEG); // straight into an east wind
    expect(Math.hypot(s.vx, s.vz)).toBeLessThan(0.5);
  });

  it('upwind is slower than a reach', () => {
    const close = forwardSpeed(simulate(20, 45 * DEG));
    const reach = forwardSpeed(simulate(20, 0));
    expect(close).toBeGreaterThan(0);
    expect(close).toBeLessThan(reach);
  });

  it('keeps momentum when the sail is lowered (inertia)', () => {
    const s = simulate(20, 0);
    const v0 = forwardSpeed(s);
    for (let i = 0; i < 60; i++) stepBoat(s, { steer: 0, sail: 0 }, { ...EAST_WIND, strength: 0 }, 1 / 60);
    expect(forwardSpeed(s)).toBeGreaterThan(v0 * 0.7);
  });

  it('can turn while stationary so you are never stuck in irons', () => {
    const s = createBoatState({ heading: 90 * DEG });
    for (let i = 0; i < 120; i++) stepBoat(s, { steer: 1, sail: 0 }, EAST_WIND, 1 / 60);
    expect(s.heading).toBeGreaterThan(110 * DEG);
  });

  it('turning bleeds speed', () => {
    const straight = simulate(15, 0);
    const turning = createBoatState({ heading: 0, sail: 1 });
    Object.assign(turning, { vx: straight.vx, vz: straight.vz });
    const v0 = forwardSpeed(turning);
    // Short hard turn starting from speed: compare with no steering.
    const a = structuredClone(turning);
    const b = structuredClone(turning);
    for (let i = 0; i < 30; i++) {
      stepBoat(a, { steer: 0, sail: 1 }, EAST_WIND, 1 / 60);
      stepBoat(b, { steer: 1, sail: 1 }, EAST_WIND, 1 / 60);
    }
    expect(v0).toBeGreaterThan(0);
    expect(forwardSpeed(b)).toBeLessThan(forwardSpeed(a));
  });

  it('sail setting is clamped to 0..1', () => {
    const s = createBoatState();
    for (let i = 0; i < 600; i++) stepBoat(s, { steer: 0, sail: 1 }, EAST_WIND, 1 / 60);
    expect(s.sail).toBe(1);
    for (let i = 0; i < 600; i++) stepBoat(s, { steer: 0, sail: -1 }, EAST_WIND, 1 / 60);
    expect(s.sail).toBe(0);
  });

  it('target speed scales with sail and wind strength', () => {
    expect(targetSpeed(0, 0, EAST_WIND)).toBe(0);
    expect(targetSpeed(1, 0, { ...EAST_WIND, strength: 0.5 })).toBeCloseTo(targetSpeed(1, 0, EAST_WIND) * 0.5);
  });
});

describe('collisions', () => {
  it('cannot sail through a circular island', () => {
    const island = circleCollider(0, -60, 20);
    const s = createBoatState({ heading: 0, sail: 1 });
    for (let i = 0; i < 60 * 30; i++) stepBoat(s, { steer: 0, sail: 1 }, EAST_WIND, 1 / 60, [island]);
    expect(Math.hypot(s.x - 0, s.z + 60)).toBeGreaterThanOrEqual(20 + BOAT.RADIUS - 0.01);
  });

  it('cannot sail through a polygon coastline', () => {
    const wall = polygonCollider([[-100, -50], [100, -50], [100, -80], [-100, -80]]);
    const s = createBoatState({ heading: 0, sail: 1 });
    for (let i = 0; i < 60 * 30; i++) stepBoat(s, { steer: 0, sail: 1 }, EAST_WIND, 1 / 60, [wall]);
    expect(s.z).toBeGreaterThan(-50);
  });

  it('reports impact speed', () => {
    const wall = polygonCollider([[-100, -5], [100, -5], [100, -80], [-100, -80]]);
    const s = createBoatState({ heading: 0, vz: -10 });
    let impact = 0;
    for (let i = 0; i < 60; i++) impact = Math.max(impact, stepBoat(s, { steer: 0, sail: 0 }, EAST_WIND, 1 / 60, [wall]).impactSpeed);
    expect(impact).toBeGreaterThan(5);
  });
});
