/**
 * Arcade sailing physics. Pure functions over plain data: no three.js, no DOM,
 * so the whole feel of the boat is unit-tested and easy to tune from config.
 *
 * Model, per fixed step:
 *  1. Rudder sets a target yaw rate; actual yaw rate eases toward it (inertia).
 *     Rudder authority grows with speed, with a floor so you can always turn out of irons.
 *  2. Sail drive = sail setting × polar efficiency(true wind angle) × wind strength.
 *     Forward speed eases toward MAX_SPEED × drive (fast up, slower coast down).
 *  3. Sideways velocity decays quickly (keel), plus a little leeway downwind.
 *  4. Turning bleeds forward speed.
 *  5. Land colliders push the hull out and kill the inbound velocity.
 */
import { BOAT } from '../config';
import { angleDiff, clamp, wrapAngle, DEG } from '../core/math';
import type { WindSample } from '../world/Wind';
import type { Collider } from '../world/colliders';
import { resolveCircleAgainst } from '../world/colliders';

export interface BoatState {
  x: number;
  z: number;
  /** Radians, 0 = north (-z), clockwise. */
  heading: number;
  /** World-space velocity. */
  vx: number;
  vz: number;
  /** Radians per second, positive = turning clockwise (to starboard). */
  yawRate: number;
  /** Sail setting 0 (furled) – 1 (full). */
  sail: number;
}

export interface BoatInput {
  /** -1 port (left) … 1 starboard (right). */
  steer: number;
  /** -1 lower … 1 raise (rate, held). */
  sail: number;
}

export type BoatParams = typeof BOAT;

export interface StepResult {
  /** Speed into the collider at impact (0 if none). */
  impactSpeed: number;
}

export function createBoatState(partial: Partial<BoatState> = {}): BoatState {
  return { x: 0, z: 0, heading: 0, vx: 0, vz: 0, yawRate: 0, sail: 0, ...partial };
}

/** Polar curve lookup, linearly interpolated. `twa` in radians, 0..π. */
export function sailEfficiency(twa: number, polar: BoatParams['POLAR'] = BOAT.POLAR): number {
  const deg = clamp(Math.abs(twa) / DEG, 0, 180);
  for (let i = 1; i < polar.length; i++) {
    const [d1, e1] = polar[i]!;
    if (deg <= d1) {
      const [d0, e0] = polar[i - 1]!;
      return e0 + ((e1 - e0) * (deg - d0)) / (d1 - d0 || 1);
    }
  }
  return polar[polar.length - 1]![1];
}

/**
 * True wind angle: 0 = sailing straight into the wind, π = dead downwind.
 * Signed: positive when the wind comes over the starboard (right) side.
 */
export function trueWindAngle(heading: number, windFrom: number): number {
  return angleDiff(heading, windFrom);
}

export type PointOfSail = 'in irons' | 'close-hauled' | 'close reach' | 'beam reach' | 'broad reach' | 'running';

export function pointOfSail(twa: number): PointOfSail {
  const d = Math.abs(twa) / DEG;
  if (d < 30) return 'in irons';
  if (d < 50) return 'close-hauled';
  if (d < 75) return 'close reach';
  if (d < 110) return 'beam reach';
  if (d < 155) return 'broad reach';
  return 'running';
}

export function forwardSpeed(s: BoatState): number {
  return s.vx * Math.sin(s.heading) - s.vz * Math.cos(s.heading);
}

/** Speed the boat would settle at under these conditions (for UI and tests). */
export function targetSpeed(sail: number, heading: number, wind: WindSample, p: BoatParams = BOAT): number {
  return p.MAX_SPEED * sail * sailEfficiency(trueWindAngle(heading, wind.from), p.POLAR) * wind.strength;
}

/** Advance the boat by `dt` seconds. Mutates `s`. */
export function stepBoat(
  s: BoatState,
  input: BoatInput,
  wind: WindSample,
  dt: number,
  colliders: readonly Collider[] = [],
  p: BoatParams = BOAT,
  /** Time-lapse: world metres per metre sailed. Only the displacement is scaled; the boat's dynamics are untouched. */
  travel = 1,
): StepResult {
  // --- Sail setting
  s.sail = clamp(s.sail + clamp(input.sail, -1, 1) * p.SAIL_RATE * dt, 0, 1);

  // Decompose velocity into the boat's frame.
  const fx = Math.sin(s.heading);
  const fz = -Math.cos(s.heading);
  // Starboard (right) vector: heading + 90°.
  const rx = -fz;
  const rz = fx;
  let fwd = s.vx * fx + s.vz * fz;
  let lat = s.vx * rx + s.vz * rz;

  // --- Steering
  const authority = p.TURN_AT_REST + (1 - p.TURN_AT_REST) * clamp(Math.abs(fwd) / p.TURN_FULL_AUTHORITY_SPEED, 0, 1);
  const targetYaw = clamp(input.steer, -1, 1) * p.MAX_TURN_RATE * authority;
  s.yawRate += (targetYaw - s.yawRate) * (1 - Math.exp(-p.YAW_RESPONSE * dt));
  s.heading = wrapAngle(s.heading + s.yawRate * dt);

  // --- Drive
  const target = targetSpeed(s.sail, s.heading, wind, p);
  const rate = target > fwd ? p.ACCEL_RATE : p.DECEL_RATE;
  fwd += (target - fwd) * (1 - Math.exp(-rate * dt));
  fwd -= Math.abs(s.yawRate) * p.TURN_DRAG * Math.max(fwd, 0) * dt;
  if (fwd < 0) fwd *= Math.exp(-2 * dt); // backwards motion only from bumps; fade it out

  // --- Lateral: keel grip plus leeway pushing downwind.
  lat *= Math.exp(-p.LATERAL_DAMPING * dt);
  const windSide = wind.dirX * rx + wind.dirZ * rz; // + = wind pushes to starboard
  lat += windSide * p.LEEWAY * s.sail * wind.strength * p.MAX_SPEED * p.LATERAL_DAMPING * dt;

  // Recompose (using the new heading so velocity follows the bow).
  const nfx = Math.sin(s.heading);
  const nfz = -Math.cos(s.heading);
  s.vx = nfx * fwd + -nfz * lat;
  s.vz = nfz * fwd + nfx * lat;

  s.x += s.vx * dt * travel;
  s.z += s.vz * dt * travel;

  // --- Collisions
  let impactSpeed = 0;
  for (const c of colliders) {
    const hit = resolveCircleAgainst(c, s.x, s.z, p.RADIUS);
    if (!hit) continue;
    s.x += hit.nx * hit.depth;
    s.z += hit.nz * hit.depth;
    const vn = s.vx * hit.nx + s.vz * hit.nz; // negative = moving into land
    if (vn < 0) {
      impactSpeed = Math.max(impactSpeed, -vn);
      s.vx -= (1 + p.RESTITUTION) * vn * hit.nx;
      s.vz -= (1 + p.RESTITUTION) * vn * hit.nz;
      // Scraping along the shore is slow going.
      s.vx *= 0.9;
      s.vz *= 0.9;
    }
  }
  return { impactSpeed };
}
