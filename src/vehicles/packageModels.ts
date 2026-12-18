/**
 * Loads the delivered model packages (boat v2, vehicles v2) as they are:
 * life size, `lights: false`, our scene's sky, lights and fog. Only the GLBs a
 * caller needs are downloaded, once.
 *
 * Conventions bridged here:
 * - Our heading: 0 = north (−z), clockwise. Package models face +Z, so
 *   rotation.y = π − heading.
 * - Package steer: vehicles in radians (+ = left), boat −1..1 (+ = port).
 */
import { createBoat, type PackageBoat } from '@pkg/boat';
import { loadVehicles, type Fleet, type PackageVehicle, type VehicleInfo } from '@pkg/vehicles';
import boatUrl from '../packages/boat-for-game/boat/Sailing_Boat.glb?url';
import mopedUrl from '../packages/vehicles-for-game/vehicles/models/Moped.glb?url';
import jeepUrl from '../packages/vehicles-for-game/vehicles/models/Jeep_4x4.glb?url';
import fleetUrl from '../packages/vehicles-for-game/vehicles/models/Sydney_Vehicles.glb?url';
import { VEHICLES, type ModelFile, type VehicleId } from './registry';

const URLS: Record<ModelFile, string> = { moped: mopedUrl, jeep: jeepUrl, fleet: fleetUrl };
const fleets = new Map<ModelFile, Promise<Fleet>>();

export const packageRotation = (heading: number): number => Math.PI - heading;

export function loadPackageBoat(): Promise<PackageBoat> {
  return createBoat({ url: boatUrl, lights: false });
}

/** A vehicle from the registry with its starting paint and parts. */
export async function spawnVehicle(id: VehicleId): Promise<PackageVehicle> {
  const spec = VEHICLES[id];
  let fleet = fleets.get(spec.file);
  if (!fleet) {
    const file = spec.file;
    fleet = loadVehicles({ [`${file}Url`]: URLS[file], lights: false });
    fleets.set(file, fleet);
  }
  const v = (await fleet).spawn(spec.type, spec.paint, { lights: false });
  for (const p of v.info.parts) v.setPart(p, spec.parts.includes(p));
  return v;
}

/** Wheel contact points in the vehicle frame (x left, z forward). */
export function wheelContacts(info: VehicleInfo): Array<[number, number]> {
  if (info.wheels === 2) return [[0, info.frontAxle], [0, info.rearAxle]];
  const t = info.track;
  return [[t, info.frontAxle], [-t, info.frontAxle], [t, info.rearAxle], [-t, info.rearAxle]];
}

/**
 * Stand a vehicle on the ground at rest: each wheel touches the terrain, the
 * body pitches and rolls to the plane through the contacts. (Step 4 replaces
 * this with the suspension model; this is the static pose.)
 */
export function restOnGround(v: PackageVehicle, x: number, z: number, heading: number, ground: (x: number, z: number) => number): void {
  const ry = packageRotation(heading);
  const c = Math.cos(ry), s = Math.sin(ry);
  // Vehicle frame → world: left (+X) and forward (+Z) rotated by ry.
  const pts = wheelContacts(v.info).map(([lx, lz]) => {
    const wx = x + lx * c + lz * s, wz = z - lx * s + lz * c;
    return { lx, lz, h: ground(wx, wz) };
  });
  const front = pts.filter((p) => p.lz > 0), rear = pts.filter((p) => p.lz <= 0);
  const avg = (a: typeof pts): number => a.reduce((n, p) => n + p.h, 0) / a.length;
  const pitch = Math.atan2(avg(front) - avg(rear), v.info.frontAxle - v.info.rearAxle);
  let roll = 0;
  if (v.info.wheels !== 2) {
    const left = pts.filter((p) => p.lx > 0), right = pts.filter((p) => p.lx < 0);
    roll = Math.atan2(avg(left) - avg(right), 2 * v.info.track);
  }
  v.object.rotation.order = 'YXZ';
  // +X rotation lifts the nose down in three.js (z forward), so pitch up = −x.
  v.object.rotation.set(-pitch, ry, roll);
  v.object.position.set(x, avg(pts), z);
}

export type { PackageBoat, PackageVehicle };

/** Longest step the package animation (suspension and sail springs) is given (s). */
const ANIMATE_STEP = 1 / 60;

/**
 * Advance a package model's animation by `dt` in steps of at most 1/60 s (at most 10; a longer
 * frame is cut short). The packages' springs are explicit and blow up on long frames.
 */
export function animateSteps<I>(dt: number, animate: (dt: number, input: I) => void, input: I): void {
  const n = Math.min(10, Math.max(1, Math.ceil(dt / ANIMATE_STEP)));
  const step = Math.min(dt, n * ANIMATE_STEP) / n;
  for (let i = 0; i < n; i++) animate(step, input);
}
