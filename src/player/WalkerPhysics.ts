/**
 * Walking, as pure functions over plain data (like the boat and car): no three.js, no DOM.
 *
 * - W/S walk forward and back, A/D turn (the chase camera follows the heading); Shift runs.
 * - Water slows the walker down to a wade; deeper than WADE_DEPTH it is a wall (no swimming yet).
 * - Ground steeper than the walkable limit (35°, slopeStats) cannot be walked up.
 * - Obstacles (trees, boulders, buildings) push the walker out.
 */
import { clamp, wrapAngle } from '../core/math';
import { type Collider, resolveCircleAgainst } from '../world/colliders';
import { WALKABLE_DEG } from '../world/terrain/slopeStats';

export const WALK = {
  /** m/s (world.json speeds: foot 5). */
  SPEED: 5,
  RUN: 7.5,
  BACK: 2,
  ACCEL: 14,
  TURN: 2.6,
  RADIUS: 0.35,
  /** Water deeper than this (m) stops the walker; between 0 and it, the walk slows to a wade. */
  WADE_DEPTH: 1.1,
  /** Speed kept at the deepest wade. */
  WADE_SLOW: 0.3,
  MAX_SLOPE: Math.tan((WALKABLE_DEG * Math.PI) / 180),
} as const;

export interface WalkerState {
  x: number;
  z: number;
  heading: number;
  /** Forward speed (m/s). */
  speed: number;
}

export interface WalkerInput {
  /** -1 back … 1 forward. */
  move: number;
  /** -1 left … 1 right. */
  turn: number;
  run?: boolean;
}

export interface WalkerWorld {
  /** Ground height (m), undefined where nothing is loaded. */
  height(x: number, z: number): number | undefined;
  /** Water depth over the ground (m), 0 when dry. */
  depth(x: number, z: number): number;
  obstacles?(x: number, z: number, r: number): readonly Collider[];
}

export function createWalkerState(partial: Partial<WalkerState> = {}): WalkerState {
  return { x: 0, z: 0, heading: 0, speed: 0, ...partial };
}

/** How fast the walker may go at a water depth (fraction of full speed). */
export function wadeFactor(depth: number): number {
  return depth <= 0 ? 1 : 1 - (1 - WALK.WADE_SLOW) * clamp(depth / WALK.WADE_DEPTH, 0, 1);
}

export function stepWalker(s: WalkerState, input: WalkerInput, world: WalkerWorld, dt: number): void {
  const move = clamp(input.move, -1, 1);
  s.heading = wrapAngle(s.heading + clamp(input.turn, -1, 1) * WALK.TURN * dt);
  const depth = world.depth(s.x, s.z);
  const full = move >= 0 ? (input.run ? WALK.RUN : WALK.SPEED) : WALK.BACK;
  const want = move * full * wadeFactor(depth);
  s.speed += clamp(want - s.speed, -WALK.ACCEL * dt, WALK.ACCEL * dt);

  const fx = Math.sin(s.heading), fz = -Math.cos(s.heading);
  const nx = s.x + fx * s.speed * dt, nz = s.z + fz * s.speed * dt;
  const h0 = world.height(s.x, s.z), h1 = world.height(nx, nz);
  const step = Math.hypot(nx - s.x, nz - s.z);
  const blocked =
    h1 === undefined ||
    world.depth(nx, nz) > WALK.WADE_DEPTH ||
    (h0 !== undefined && step > 1e-6 && (h1 - h0) / step > WALK.MAX_SLOPE);
  if (blocked) {
    s.speed = 0;
    return;
  }
  s.x = nx;
  s.z = nz;
  if (!world.obstacles) return;
  for (const c of world.obstacles(s.x, s.z, WALK.RADIUS + 1)) {
    const hit = resolveCircleAgainst(c, s.x, s.z, WALK.RADIUS);
    if (!hit) continue;
    s.x += hit.nx * hit.depth;
    s.z += hit.nz * hit.depth;
  }
}
