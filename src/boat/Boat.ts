/**
 * Boat entity: owns physics state, interpolates it for rendering, floats the delivered
 * boat model (package v2) on the waves, and feeds the package its animation inputs
 * (sail, rudder, heel, wake). The engine owns movement; the package only animates.
 *
 * Package axes: bow +Z, port +X. Our heading: 0 = north (−z), clockwise.
 */
import * as THREE from 'three';
import { BOAT } from '../config';
import { angleDiff, damp, dampAngle } from '../core/math';
import { animateSteps, loadPackageBoat, type PackageBoat, packageRotation } from '../vehicles/packageModels';
import type { Collider } from '../world/colliders';
import type { WindSample } from '../world/Wind';
import { type BoatInput, type BoatState, createBoatState, forwardSpeed, stepBoat } from './BoatPhysics';

/** The model's wake and sails look like this at most (m/s): the boat may go faster at sea. */
const VISUAL_MAX_SPEED = 12;

export class Boat {
  readonly state: BoatState;
  private readonly prev: BoatState;
  /** The delivered model, once loaded. */
  model: PackageBoat | null = null;
  /** Resolves when the model is in the scene. */
  readonly ready: Promise<PackageBoat>;
  private parent: THREE.Object3D | null = null;
  halfLength = 4;
  private halfBeam = 1.3;

  /** Interpolated render-time pose (what the camera should follow). */
  readonly renderPosition = new THREE.Vector3();
  renderHeading = 0;
  visible = true;

  private pitch = 0;
  /** Current visual roll from the waves (radians, + = starboard up), for the camera. */
  roll = 0;
  private bob = 0;
  private lastSpeed = 0;
  private steer = 0;

  constructor(initial: Partial<BoatState> = {}) {
    this.state = createBoatState(initial);
    this.prev = { ...this.state };
    this.renderPosition.set(this.state.x, 0, this.state.z);
    this.renderHeading = this.state.heading;
    this.ready = loadPackageBoat().then((m) => {
      this.model = m;
      m.object.name = 'boat';
      this.halfLength = m.info.hullLength / 2;
      this.halfBeam = m.info.beam / 2;
      if (this.parent) this.parent.add(m.object, m.wake);
      return m;
    });
  }

  addTo(scene: THREE.Object3D): void {
    this.parent = scene;
    if (this.model) scene.add(this.model.object, this.model.wake);
  }

  /** @param travel time-lapse: world metres covered per metre sailed (1 near land). */
  fixedUpdate(dt: number, input: BoatInput, wind: WindSample, colliders: readonly Collider[], travel = 1): number {
    Object.assign(this.prev, this.state);
    this.steer = input.steer;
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
    this.model?.clearWake();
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
    const L = this.halfLength, B = this.halfBeam;
    const hBow = heightAt(x + fx * L, z + fz * L);
    const hStern = heightAt(x - fx * L, z - fz * L);
    const hStbd = heightAt(x + rx * B, z + rz * B);
    const hPort = heightAt(x - rx * B, z - rz * B);
    const targetY = (hBow + hStern + hStbd + hPort) * 0.25;
    const targetPitch = Math.atan2(hBow - hStern, L * 2);
    const targetRoll = Math.atan2(hStbd - hPort, B * 2);
    this.bob = damp(this.bob, targetY, 6, dt);
    this.pitch = dampAngle(this.pitch, targetPitch, 5, dt);
    this.roll = dampAngle(this.roll, targetRoll, 3.5, dt);
    this.renderPosition.set(x, this.bob, z);

    const m = this.model;
    if (!m) return;
    m.object.visible = m.wake.visible = this.visible;
    m.object.position.copy(this.renderPosition);
    // Bow up is −x about the bow-forward (+Z) frame; starboard up is −z (port is +X).
    m.object.rotation.set(-this.pitch, packageRotation(heading), -this.roll, 'YXZ');
    const fwd = this.forwardSpeed;
    const shown = Math.sign(fwd) * Math.min(Math.abs(fwd), VISUAL_MAX_SPEED);
    const accel = dt > 0 ? (shown - this.lastSpeed) / dt : 0;
    this.lastSpeed = shown;
    animateSteps(dt, (t, input) => m.animate(t, input), {
      speed: shown,
      // Ours: + steers to starboard; the package: + turns to port.
      steer: -this.steer,
      acceleration: Math.max(-4, Math.min(4, accel)),
      sails: s.sail,
      // Toward which the wind blows, as an angle about Y from +Z.
      wind: { angle: -wind.from, strength: wind.strength },
      height: heightAt,
    });
  }

  /** Pick the model's detail for the camera (world metres). */
  updateDetail(camera: THREE.Camera): void {
    this.model?.updateDetail(camera);
  }

  dispose(): void {
    const m = this.model;
    if (!m) return;
    m.object.removeFromParent();
    m.wake.removeFromParent();
  }
}
