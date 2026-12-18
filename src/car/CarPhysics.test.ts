import { describe, expect, it } from 'vitest';
import { CAR } from '../config';
import { polygonCollider } from '../world/colliders';
import { type CarWorld, carForwardSpeed, createCarState, stepCar } from './CarPhysics';

const DT = 1 / 60;
const flat: CarWorld = { height: () => 2 };

function run(world: CarWorld, seconds: number, input: Parameters<typeof stepCar>[1], s = createCarState()) {
  for (let t = 0; t < seconds; t += DT) stepCar(s, input, world, DT);
  return s;
}

describe('car physics', () => {
  it('accelerates to about top speed on a flat road and no further', () => {
    const s = run(flat, 30, { steer: 0, throttle: 1 });
    const v = carForwardSpeed(s);
    expect(v).toBeGreaterThan(CAR.MAX_SPEED * 0.85);
    expect(v).toBeLessThanOrEqual(CAR.MAX_SPEED + 0.01);
  });

  it('reaches 100 km/h in a believable time for a 4x4 (6–16 s)', () => {
    const s = createCarState();
    let t = 0;
    while (carForwardSpeed(s) * CAR.KMH_PER_UNIT < 100 && t < 30) {
      stepCar(s, { steer: 0, throttle: 1 }, flat, DT);
      t += DT;
    }
    expect(t).toBeGreaterThan(6);
    expect(t).toBeLessThan(16);
  });

  it('heading 0 drives north (-z)', () => {
    const s = run(flat, 2, { steer: 0, throttle: 1 });
    expect(s.z).toBeLessThan(-5);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
  });

  it('brakes, then reverses', () => {
    const s = run(flat, 5, { steer: 0, throttle: 1 });
    run(flat, 1.5, { steer: 0, throttle: -1 }, s);
    expect(carForwardSpeed(s)).toBeLessThan(carForwardSpeed(run(flat, 5, { steer: 0, throttle: 1 })));
    run(flat, 6, { steer: 0, throttle: -1 }, s);
    expect(carForwardSpeed(s)).toBeLessThan(-1);
    expect(carForwardSpeed(s)).toBeGreaterThanOrEqual(-CAR.MAX_REVERSE - 0.01);
  });

  it('steering right turns clockwise; a full lock circle is a sensible size', () => {
    const s = run(flat, 3, { steer: 0, throttle: 0.4 });
    const h0 = s.heading;
    run(flat, 0.5, { steer: 1, throttle: 0.2 }, s);
    expect(s.heading).toBeGreaterThan(h0);
    // Turning radius at low speed: wheelbase / tan(max lock) ≈ 4 m.
    expect(CAR.WHEELBASE / Math.tan(CAR.MAX_STEER)).toBeGreaterThan(3);
    expect(CAR.WHEELBASE / Math.tan(CAR.MAX_STEER)).toBeLessThan(6);
  });

  it('coasts to a stop', () => {
    const s = run(flat, 5, { steer: 0, throttle: 1 });
    run(flat, 40, { steer: 0, throttle: 0 }, s);
    expect(Math.hypot(s.vx, s.vz)).toBeLessThan(0.05);
  });

  it('stops at the water and never enters it', () => {
    // Land for z > -30, sea beyond.
    const shore: CarWorld = { height: (_x, z) => (z > -30 ? 1.5 : -2) };
    const s = run(shore, 10, { steer: 0, throttle: 1 });
    expect(s.z).toBeGreaterThan(-30);
  });

  it('is pushed out of a building footprint', () => {
    const wall = polygonCollider([[-20, -40], [20, -40], [20, -60], [-20, -60]]);
    const world: CarWorld = { height: () => 2, obstacles: () => [wall] };
    const s = run(world, 10, { steer: 0, throttle: 1 });
    expect(s.z).toBeGreaterThan(-40);
  });

  it('is slower off the road and slows on a climb', () => {
    const off = run({ height: () => 2, surface: () => 0.5 }, 30, { steer: 0, throttle: 1 });
    expect(carForwardSpeed(off)).toBeLessThan(CAR.MAX_SPEED * 0.55);
    // Ground rising to the north (-z): 20% grade.
    const hill: CarWorld = { height: (_x, z) => 10 - z * 0.2 };
    const climb = run(hill, 30, { steer: 0, throttle: 1 });
    expect(carForwardSpeed(climb)).toBeLessThan(carForwardSpeed(run(flat, 30, { steer: 0, throttle: 1 })) * 0.9);
  });

  describe('water', () => {
    // A lake shore along z: dry north of z = 0, deepening 1 cm per metre southward (+z).
    const lake = (depthAt: (z: number) => number): CarWorld => ({ height: () => 2, depth: (_x, z) => Math.max(0, depthAt(z)) });

    it('fords shallow water slowly without stalling', () => {
      const s = run(lake(() => 0.3), 20, { steer: 0, throttle: 1 }, createCarState({ heading: Math.PI }));
      expect(s.stalled).toBeFalsy();
      expect(carForwardSpeed(s)).toBeGreaterThan(2);
      expect(carForwardSpeed(s)).toBeLessThan(CAR.MAX_SPEED * 0.5);
    });

    it('wades 0.5–0.9 m at walking pace; rushing in floods the engine', () => {
      const slow = run(lake(() => 0.7), 15, { steer: 0, throttle: 1 }, createCarState({ heading: Math.PI }));
      expect(slow.stalled).toBeFalsy();
      expect(carForwardSpeed(slow)).toBeLessThanOrEqual(CAR.WADE_SPEED + 0.01);
      const fast = createCarState({ heading: Math.PI, vz: 12 });
      stepCar(fast, { steer: 0, throttle: 1 }, lake(() => 0.7), DT);
      expect(fast.stalled).toBe(true);
    });

    it('stalls in deeper water and stays stalled; never drives deeper than DEEP', () => {
      const s = run(lake((z) => z * 0.01), 120, { steer: 0, throttle: 1 }, createCarState({ heading: Math.PI }));
      expect(s.stalled).toBe(true);
      expect(s.z * 0.01).toBeLessThanOrEqual(CAR.DEEP + 0.05);
      const z = s.z;
      run(lake((q) => q * 0.01), 5, { steer: 0, throttle: 1 }, s);
      expect(s.z).toBeLessThanOrEqual(z + 0.5);
    });
  });
});
