/**
 * A drivable vehicle from the registry: our car physics (with the registry's tuning) moves
 * it; the delivered package model only animates (wheels, steering, lean, suspension).
 * Parked, it stands on its wheels; driven, it follows the ground at its wheel contacts.
 *
 * Package axes: front +Z, left +X. Our heading: 0 = north (−z), clockwise.
 */
import * as THREE from 'three';
import { CAR } from '../config';
import { angleDiff, clamp, damp, dampAngle } from '../core/math';
import { type CarInput, type CarParams, type CarState, type CarWorld, carForwardSpeed, createCarState, stepCar } from '../car/CarPhysics';
import { animateSteps, packageRotation, type PackageVehicle, spawnVehicle, wheelContacts } from './packageModels';
import type { VehicleSpec } from './registry';

export class Vehicle {
  readonly state: CarState;
  private readonly prev: CarState;
  readonly params: CarParams;
  model: PackageVehicle | null = null;
  readonly ready: Promise<PackageVehicle>;
  private parent: THREE.Object3D | null = null;
  readonly renderPosition = new THREE.Vector3();
  renderHeading = 0;
  /** Visual roll (radians), for the camera. */
  roll = 0;
  private pitch = 0;
  private y = 0;
  private settled = false;
  private lastSpeed = 0;
  private braking = false;
  /** Seconds the vehicle has been upside down or stuck (for the recovery hint). */
  stuckFor = 0;

  constructor(readonly spec: VehicleSpec) {
    const { sandGrip: _sand, ...tuning } = spec.physics;
    this.params = { ...CAR, ...tuning } as CarParams;
    this.state = createCarState();
    this.prev = { ...this.state };
    this.ready = spawnVehicle(spec.id).then((m) => {
      this.model = m;
      m.object.name = `vehicle:${spec.id}`;
      m.object.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
      });
      m.setParked(true);
      if (this.parent) this.parent.add(m.object);
      return m;
    });
  }

  addTo(parent: THREE.Object3D): void {
    this.parent = parent;
    if (this.model) parent.add(this.model.object);
  }

  get speed(): number {
    return Math.hypot(this.state.vx, this.state.vz);
  }

  get forwardSpeed(): number {
    return carForwardSpeed(this.state);
  }

  /** Is a point within reach to get in (m)? */
  near(x: number, z: number, reach = 3.5): boolean {
    const half = this.model ? this.model.info.length / 2 : 2;
    return Math.hypot(x - this.state.x, z - this.state.z) < half + reach;
  }

  fixedUpdate(dt: number, input: CarInput, world: CarWorld): number {
    Object.assign(this.prev, this.state);
    const fwd = this.forwardSpeed;
    this.braking = (input.throttle < 0 && fwd > 0.5) || (input.throttle > 0 && fwd < -0.5) || !!input.handbrake;
    const hit = stepCar(this.state, input, world, dt, this.params).impactSpeed;
    this.stuckFor = this.state.stalled || (Math.abs(input.throttle) > 0.5 && this.speed < 0.2) ? this.stuckFor + dt : 0;
    return hit;
  }

  /** Stand it at x/z, at rest, engine fine (spawn, parking, recovery). */
  place(x: number, z: number, heading: number): void {
    Object.assign(this.state, { x, z, heading, vx: 0, vz: 0, yawRate: 0, steer: 0, stalled: false });
    Object.assign(this.prev, this.state);
    this.settled = false;
    this.stuckFor = 0;
  }

  setDriven(on: boolean): void {
    this.model?.setParked(!on);
  }

  render(alpha: number, dt: number, ground: (x: number, z: number) => number, camera: THREE.Camera): void {
    const m = this.model;
    const s = this.state;
    const p = this.prev;
    const x = p.x + (s.x - p.x) * alpha;
    const z = p.z + (s.z - p.z) * alpha;
    const heading = p.heading + angleDiff(p.heading, s.heading) * alpha;
    this.renderHeading = heading;
    if (!m) {
      this.renderPosition.set(x, ground(x, z), z);
      return;
    }
    // The ground under each wheel: height from their mean, pitch and roll from the plane.
    const ry = packageRotation(heading);
    const c = Math.cos(ry), sn = Math.sin(ry);
    const pts = wheelContacts(m.info).map(([lx, lz]) => ({ lx, lz, h: ground(x + lx * c + lz * sn, z - lx * sn + lz * c) }));
    const avg = (a: typeof pts): number => a.reduce((n, q) => n + q.h, 0) / Math.max(1, a.length);
    const front = pts.filter((q) => q.lz > 0), rear = pts.filter((q) => q.lz <= 0);
    const targetY = avg(pts);
    const targetPitch = Math.atan2(avg(front) - avg(rear), m.info.frontAxle - m.info.rearAxle);
    let targetRoll = 0;
    if (m.info.wheels !== 2) {
      const left = pts.filter((q) => q.lx > 0), right = pts.filter((q) => q.lx < 0);
      targetRoll = Math.atan2(avg(left) - avg(right), 2 * m.info.track);
    }
    const k = this.settled ? 1 : 1e3;
    this.settled = true;
    this.y = damp(this.y, targetY, 14 * k, dt);
    this.pitch = dampAngle(this.pitch, targetPitch, 9 * k, dt);
    this.roll = dampAngle(this.roll, targetRoll, 9 * k, dt);
    this.renderPosition.set(x, this.y, z);
    m.object.position.copy(this.renderPosition);
    // Nose up is −x about the front-forward (+Z) frame; left side up is +z (left is +X).
    m.object.rotation.set(-this.pitch, ry, this.roll, 'YXZ');

    const fwd = this.forwardSpeed;
    const accel = dt > 0 ? clamp((fwd - this.lastSpeed) / dt, -12, 12) : 0;
    this.lastSpeed = fwd;
    animateSteps(dt, (t, input) => m.animate(t, input), {
      speed: fwd,
      // Ours: + is a right turn; the package: + is left.
      steer: -s.steer,
      acceleration: accel,
      // Centripetal pull toward the inside of the turn; + is toward the left.
      sideForce: clamp(-fwd * s.yawRate, -12, 12),
      brake: this.braking,
    });
    m.updateDetail(camera);
  }

  /**
   * Tyre contact points in world metres at the rendered pose (for effects), with the tyre width,
   * ground speed along the vehicle and sideways slip.
   */
  wheelPoints(): Array<{ x: number; z: number; width: number; speed: number; slip: number; dirX: number; dirZ: number }> {
    const m = this.model;
    if (!m) return [];
    const h = this.renderHeading;
    const ry = packageRotation(h);
    const c = Math.cos(ry), sn = Math.sin(ry);
    const s = this.state;
    const speed = Math.abs(this.forwardSpeed);
    // Right is (cos h, sin h) in our frame; slip is the sideways part of the velocity.
    const slip = Math.abs(s.vx * Math.cos(h) + s.vz * Math.sin(h));
    const sign = this.forwardSpeed < 0 ? -1 : 1;
    const dirX = Math.sin(h) * sign, dirZ = -Math.cos(h) * sign;
    const p = this.renderPosition;
    return wheelContacts(m.info).map(([lx, lz]) => ({ x: p.x + lx * c + lz * sn, z: p.z - lx * sn + lz * c, width: m.info.wheelWidth, speed, slip, dirX, dirZ }));
  }

  dispose(): void {
    this.model?.object.removeFromParent();
  }
}
