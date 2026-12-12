/**
 * Boat entity: owns physics state, interpolates it for rendering, floats the
 * model on the waves, and drives sail and wake visuals.
 */
import * as THREE from 'three';
import { BOAT } from '../config';
import { angleDiff, damp, dampAngle } from '../core/math';
import type { Collider } from '../world/colliders';
import type { WindSample } from '../world/Wind';
import { BOAT_VISUAL_SCALE, BoatModel } from './BoatModel';
import {
  type BoatInput,
  type BoatState,
  createBoatState,
  forwardSpeed,
  sailEfficiency,
  stepBoat,
  trueWindAngle,
} from './BoatPhysics';
import { WakeTrail } from './WakeTrail';

const HALF_LENGTH = 3.2 * BOAT_VISUAL_SCALE;
const HALF_BEAM = 1.1 * BOAT_VISUAL_SCALE;

export class Boat {
  readonly state: BoatState;
  private readonly prev: BoatState;
  readonly model = new BoatModel();
  readonly wake = new WakeTrail();

  /** Interpolated render-time pose (what the camera should follow). */
  readonly renderPosition = new THREE.Vector3();
  renderHeading = 0;

  private pitch = 0;
  /** Current visual roll (radians, + = heeling to port), for the camera. */
  roll = 0;
  private bob = 0;

  constructor(initial: Partial<BoatState> = {}) {
    this.state = createBoatState(initial);
    this.prev = { ...this.state };
    this.renderPosition.set(this.state.x, 0, this.state.z);
    this.renderHeading = this.state.heading;
  }

  addTo(scene: THREE.Object3D): void {
    scene.add(this.model.root, this.wake.mesh);
  }

  /** @param travel time-lapse: world metres covered per metre sailed (1 near land). */
  fixedUpdate(dt: number, input: BoatInput, wind: WindSample, colliders: readonly Collider[], travel = 1): number {
    Object.assign(this.prev, this.state);
    return stepBoat(this.state, input, wind, dt, colliders, BOAT, travel).impactSpeed;
  }

  get speed(): number {
    return Math.hypot(this.state.vx, this.state.vz);
  }

  get forwardSpeed(): number {
    return forwardSpeed(this.state);
  }

  /** Teleport (spawn, fast travel, debug). Resets interpolation. */
  place(x: number, z: number, heading: number): void {
    Object.assign(this.state, { x, z, heading, vx: 0, vz: 0, yawRate: 0 });
    Object.assign(this.prev, this.state);
    this.wake.reset();
  }

  render(alpha: number, dt: number, wind: WindSample, heightAt: (x: number, z: number) => number): void {
    const s = this.state;
    const p = this.prev;
    const x = p.x + (s.x - p.x) * alpha;
    const z = p.z + (s.z - p.z) * alpha;
    const heading = p.heading + angleDiff(p.heading, s.heading) * alpha;
    this.renderHeading = heading;

    // Buoyancy: sample the surface at bow, stern, port and starboard.
    const fx = Math.sin(heading), fz = -Math.cos(heading);
    const rx = -fz, rz = fx;
    const hBow = heightAt(x + fx * HALF_LENGTH, z + fz * HALF_LENGTH);
    const hStern = heightAt(x - fx * HALF_LENGTH, z - fz * HALF_LENGTH);
    const hStbd = heightAt(x + rx * HALF_BEAM, z + rz * HALF_BEAM);
    const hPort = heightAt(x - rx * HALF_BEAM, z - rz * HALF_BEAM);
    const targetY = (hBow + hStern + hStbd + hPort) * 0.25;
    const targetPitch = Math.atan2(hBow - hStern, HALF_LENGTH * 2);
    const targetWaveRoll = Math.atan2(hStbd - hPort, HALF_BEAM * 2);

    const twa = trueWindAngle(heading, wind.from);
    const eff = sailEfficiency(twa);
    // Heel to leeward with sail force; lean slightly out of hard turns.
    const heel = (twa >= 0 ? 1 : -1) * BOAT.HEEL_MAX * s.sail * eff * wind.strength * Math.sin(Math.abs(twa));
    const turnLean = -s.yawRate * 0.06 * Math.min(this.forwardSpeed / 8, 1);

    this.bob = damp(this.bob, targetY, 6, dt);
    this.pitch = dampAngle(this.pitch, targetPitch, 5, dt);
    this.roll = dampAngle(this.roll, targetWaveRoll + heel + turnLean, 3.5, dt);

    this.renderPosition.set(x, this.bob, z);
    this.model.root.position.copy(this.renderPosition);
    this.model.root.rotation.y = -heading;
    this.model.body.rotation.x = this.pitch;
    this.model.body.rotation.z = this.roll;

    this.model.animate(dt, twa, s.sail, eff, wind.strength, heading, wind.from);
    this.wake.update(dt, x - fx * HALF_LENGTH, z - fz * HALF_LENGTH, rx, rz, this.speed, heightAt);
  }

  dispose(): void {
    this.model.dispose();
    this.wake.dispose();
  }
}
