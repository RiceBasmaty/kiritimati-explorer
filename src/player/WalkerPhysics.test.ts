import { describe, expect, it } from 'vitest';
import { createWalkerState, stepWalker, WALK, type WalkerWorld } from './WalkerPhysics';

const DT = 1 / 60;
const run = (world: WalkerWorld, seconds: number, input: Parameters<typeof stepWalker>[1], s = createWalkerState()) => {
  for (let t = 0; t < seconds; t += DT) stepWalker(s, input, world, DT);
  return s;
};

describe('walking', () => {
  const flat: WalkerWorld = { height: () => 3, depth: () => 0 };

  it('walks at 5 m/s and runs faster', () => {
    expect(run(flat, 3, { move: 1, turn: 0 }).speed).toBeCloseTo(WALK.SPEED, 1);
    expect(run(flat, 3, { move: 1, turn: 0, run: true }).speed).toBeCloseTo(WALK.RUN, 1);
  });

  it('wades slower in shallow water and stops at deep water', () => {
    // Heading north (−z): dry, then 0.6 m deep from z < −10, 1.5 m from z < −30.
    const shore: WalkerWorld = { height: () => 0, depth: (_x, z) => (z < -30 ? 1.5 : z < -10 ? 0.6 : 0) };
    const s = run(shore, 3.5, { move: 1, turn: 0 });
    expect(s.z).toBeLessThan(-10);
    expect(s.speed).toBeLessThan(WALK.SPEED * 0.8);
    run(shore, 30, { move: 1, turn: 0 }, s);
    expect(s.z).toBeGreaterThan(-30.1);
  });

  it('cannot walk up ground steeper than the walkable limit, but can walk down it', () => {
    const cliff: WalkerWorld = { height: (_x, z) => Math.max(0, -z) * 1.2, depth: () => 0 };
    const up = run(cliff, 5, { move: 1, turn: 0 });
    expect(up.z).toBeGreaterThan(-0.2);
    const down = run(cliff, 2, { move: 1, turn: 0 }, createWalkerState({ z: -20, heading: Math.PI }));
    expect(down.z).toBeGreaterThan(-12);
  });
});
