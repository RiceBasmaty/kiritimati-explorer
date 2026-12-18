/**
 * Arcade 4x4 physics. Pure functions over plain data, like BoatPhysics: no
 * three.js, no DOM, so the handling is unit-tested and tuned from config.
 *
 * Model, per fixed step:
 *  1. Front wheels ease toward the steering input; lock shrinks with speed.
 *  2. Throttle accelerates (fading toward top speed), or brakes when it opposes
 *     the motion, then reverses. Coasting loses speed to rolling and air drag.
 *  3. Yaw follows the bicycle model: forward speed / wheelbase × tan(steer).
 *  4. Tyres kill sideways velocity (grip); the handbrake lets the rear slide.
 *  5. Slopes pull the car downhill; off the road the top speed drops.
 *  6. Obstacles (building footprints) push the car out.
 *  7. Water: fordable below FORD, slow to WADE (too fast floods the engine), deeper stalls.
 */
import { CAR } from '../config';
import { clamp, wrapAngle } from '../core/math';
import { type Collider, resolveCircleAgainst } from '../world/colliders';

export interface CarState {
  x: number;
  z: number;
  /** Radians, 0 = north (-z), clockwise (as the boat). */
  heading: number;
  vx: number;
  vz: number;
  yawRate: number;
  /** Current front-wheel angle (radians, + = right). */
  steer: number;
  /** The engine drowned in deep water: no drive until recovered. */
  stalled?: boolean;
}

export interface CarInput {
  /** -1 left … 1 right. */
  steer: number;
  /** -1 brake / reverse … 1 accelerate. */
  throttle: number;
  handbrake?: boolean;
}

/** What the car stands on, sampled by the caller (world x/z). */
export interface CarWorld {
  /** Ground height (m); undefined or below CAR.SHORE is water. */
  height(x: number, z: number): number | undefined;
  /** 1 on a road, lower off it (scales top speed). */
  surface?(x: number, z: number): number;
  /** Water depth over the ground (m), 0 on dry land. Without it, ground below SHORE is water. */
  depth?(x: number, z: number): number;
  /** Obstacles near a point (building footprints, landmarks). */
  obstacles?(x: number, z: number, r: number): readonly Collider[];
}

export type CarParams = typeof CAR;

export interface CarStepResult {
  /** Speed into a wall or the shore (0 if none). */
  impactSpeed: number;
}

export function createCarState(partial: Partial<CarState> = {}): CarState {
  return { x: 0, z: 0, heading: 0, vx: 0, vz: 0, yawRate: 0, steer: 0, ...partial };
}

export function carForwardSpeed(s: CarState): number {
  return s.vx * Math.sin(s.heading) - s.vz * Math.cos(s.heading);
}

export function isLand(world: CarWorld, x: number, z: number, p: CarParams = CAR): boolean {
  const h = world.height(x, z);
  if (h === undefined) return false;
  return world.depth ? world.depth(x, z) <= 0 : h > p.SHORE;
}

/** Water depth at a point (m): from the world, or ground below SHORE counts as deep. */
export function waterDepth(world: CarWorld, x: number, z: number, p: CarParams = CAR): number {
  const h = world.height(x, z);
  if (h === undefined) return Infinity;
  return world.depth ? world.depth(x, z) : h > p.SHORE ? 0 : Infinity;
}

/** Advance the car by `dt` seconds. Mutates `s`. */
export function stepCar(s: CarState, input: CarInput, world: CarWorld, dt: number, p: CarParams = CAR): CarStepResult {
  const fx = Math.sin(s.heading);
  const fz = -Math.cos(s.heading);
  const rx = -fz;
  const rz = fx;
  let fwd = s.vx * fx + s.vz * fz;
  let lat = s.vx * rx + s.vz * rz;
  // --- Water: fordable, then slow and risky, then the engine drowns.
  const depth = waterDepth(world, s.x, s.z, p);
  if (depth > p.WADE || (depth > p.FORD && Math.abs(fwd) > p.WADE_SPEED + 0.5)) s.stalled = true;
  const throttle = s.stalled ? 0 : clamp(input.throttle, -1, 1);

  // --- Steering: less lock at speed so the car stays drivable on a keyboard.
  const lock = p.MAX_STEER + (p.MIN_STEER - p.MAX_STEER) * clamp(Math.abs(fwd) / p.MAX_SPEED, 0, 1);
  const want = clamp(input.steer, -1, 1) * lock;
  s.steer += (want - s.steer) * (1 - Math.exp(-p.STEER_RESPONSE * dt));

  // --- Engine and brakes
  const surface = world.surface ? clamp(world.surface(s.x, s.z), 0.2, 1) : 1;
  let top = p.MAX_SPEED * surface;
  if (depth > 0) top = depth > p.FORD ? Math.min(top, p.WADE_SPEED) : top * (1 - 0.6 * (depth / p.FORD));
  if (throttle > 0) {
    if (fwd < -0.3) fwd = Math.min(0, fwd + p.BRAKE * throttle * dt);
    else fwd += p.ACCEL * throttle * Math.max(0, 1 - (fwd / top) ** 2) * dt;
  } else if (throttle < 0) {
    if (fwd > 0.3) fwd = Math.max(0, fwd + p.BRAKE * throttle * dt);
    else fwd += p.ACCEL * 0.6 * throttle * Math.max(0, 1 + fwd / p.MAX_REVERSE) * dt;
  }
  if (input.handbrake) fwd -= Math.sign(fwd) * Math.min(Math.abs(fwd), p.BRAKE * 0.45 * dt);
  // Coasting: rolling resistance and air drag; above the surface's top speed, slow down to it.
  const coast = throttle === 0 ? p.ROLL + p.DRAG * fwd * fwd : p.ROLL * 0.2;
  fwd -= Math.sign(fwd) * Math.min(Math.abs(fwd), coast * dt);
  // Water drags at the wheels and body.
  if (depth > 0) fwd -= Math.sign(fwd) * Math.min(Math.abs(fwd), 6 * Math.min(depth, 1.5) ** 2 * Math.abs(fwd) * dt);
  if (fwd > top) fwd += (top - fwd) * (1 - Math.exp(-1.5 * dt));

  // --- Slope: gravity along the heading.
  const h0 = world.height(s.x - fx * 1.4, s.z - fz * 1.4);
  const h1 = world.height(s.x + fx * 1.4, s.z + fz * 1.4);
  if (h0 !== undefined && h1 !== undefined) {
    const slope = clamp((h1 - h0) / 2.8, -0.8, 0.8);
    fwd -= p.GRAVITY * slope * dt;
  }

  // --- Yaw (bicycle model) and tyre grip.
  s.yawRate = (fwd / p.WHEELBASE) * Math.tan(s.steer) * (input.handbrake ? 1.35 : 1);
  s.heading = wrapAngle(s.heading + s.yawRate * dt);
  lat *= Math.exp(-(input.handbrake ? p.HANDBRAKE_GRIP : p.GRIP) * dt);

  const nfx = Math.sin(s.heading);
  const nfz = -Math.cos(s.heading);
  s.vx = nfx * fwd - nfz * lat;
  s.vz = nfz * fwd + nfx * lat;

  // --- Move, but never off the loaded world or into water too deep to stand in.
  const ox = s.x;
  const oz = s.z;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  let impactSpeed = 0;
  // Probe the end of the car that leads (the bumper), so it stops at the water's edge.
  const lead = (fwd < 0 ? -1 : 1) * p.RADIUS;
  if (waterDepth(world, s.x + nfx * lead, s.z + nfz * lead, p) > p.DEEP || waterDepth(world, s.x, s.z, p) > p.DEEP) {
    impactSpeed = Math.hypot(s.vx, s.vz);
    s.x = ox;
    s.z = oz;
    s.vx *= -p.RESTITUTION;
    s.vz *= -p.RESTITUTION;
  }

  // --- Obstacles
  if (world.obstacles) {
    for (const c of world.obstacles(s.x, s.z, p.RADIUS + 1)) {
      const hit = resolveCircleAgainst(c, s.x, s.z, p.RADIUS);
      if (!hit) continue;
      s.x += hit.nx * hit.depth;
      s.z += hit.nz * hit.depth;
      const vn = s.vx * hit.nx + s.vz * hit.nz;
      if (vn < 0) {
        impactSpeed = Math.max(impactSpeed, -vn);
        s.vx -= (1 + p.RESTITUTION) * vn * hit.nx;
        s.vz -= (1 + p.RESTITUTION) * vn * hit.nz;
        s.vx *= 0.85;
        s.vz *= 0.85;
      }
    }
  }
  return { impactSpeed };
}
