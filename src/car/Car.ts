/**
 * Car entity: owns the 4x4's physics state, interpolates it for rendering and
 * sits the model on the terrain (height from four wheel contacts, pitch and
 * roll eased like a soft suspension, a little lean out of turns).
 */
import * as THREE from 'three';
import { CAR } from '../config';
import { angleDiff, clamp, damp, dampAngle } from '../core/math';
import { CAR_SIZE, CarModel } from './CarModel';
import { type CarInput, type CarState, type CarWorld, carForwardSpeed, createCarState, stepCar } from './CarPhysics';

export class Car {
  readonly state: CarState;
  private readonly prev: CarState;
  readonly model = new CarModel();
  readonly renderPosition = new THREE.Vector3();
  renderHeading = 0;
  /** Visual roll (radians), for the camera. */
  roll = 0;
  private pitch = 0;
  private y = 0;
  private settled = false;

  constructor() {
    this.state = createCarState();
    this.prev = { ...this.state };
    this.model.visible = false;
  }

  addTo(scene: THREE.Object3D): void {
    scene.add(this.model.root);
  }

  fixedUpdate(dt: number, input: CarInput, world: CarWorld): number {
    Object.assign(this.prev, this.state);
    return stepCar(this.state, input, world, dt, CAR).impactSpeed;
  }

  get speed(): number {
    return Math.hypot(this.state.vx, this.state.vz);
  }

  get forwardSpeed(): number {
    return carForwardSpeed(this.state);
  }

  place(x: number, z: number, heading: number): void {
    Object.assign(this.state, { x, z, heading, vx: 0, vz: 0, yawRate: 0, steer: 0 });
    Object.assign(this.prev, this.state);
    this.settled = false;
  }

  render(alpha: number, dt: number, ground: (x: number, z: number) => number): void {
    const s = this.state;
    const p = this.prev;
    const x = p.x + (s.x - p.x) * alpha;
    const z = p.z + (s.z - p.z) * alpha;
    const heading = p.heading + angleDiff(p.heading, s.heading) * alpha;
    this.renderHeading = heading;

    const fx = Math.sin(heading), fz = -Math.cos(heading);
    const rx = -fz, rz = fx;
    const hb = CAR_SIZE.wheelBase / 2;
    const ht = CAR_SIZE.track / 2;
    const fl = ground(x + fx * hb - rx * ht, z + fz * hb - rz * ht);
    const fr = ground(x + fx * hb + rx * ht, z + fz * hb + rz * ht);
    const rl = ground(x - fx * hb - rx * ht, z - fz * hb - rz * ht);
    const rr = ground(x - fx * hb + rx * ht, z - fz * hb + rz * ht);
    const targetY = (fl + fr + rl + rr) / 4;
    const targetPitch = Math.atan2((fl + fr - rl - rr) / 2, CAR_SIZE.wheelBase);
    // rotateZ(+) lifts the right side.
    const targetRoll = Math.atan2((fr + rr - fl - rl) / 2, CAR_SIZE.track);
    // Body roll out of the turn: the faster and tighter, the more it leans.
    const lean = clamp(s.yawRate * this.forwardSpeed * 0.006, -0.07, 0.07);

    const k = this.settled ? 1 : 1e3;
    this.settled = true;
    this.y = damp(this.y, targetY, 14 * k, dt);
    this.pitch = dampAngle(this.pitch, targetPitch, 9 * k, dt);
    this.roll = dampAngle(this.roll, targetRoll, 9 * k, dt);

    this.renderPosition.set(x, this.y, z);
    const root = this.model.root;
    root.position.copy(this.renderPosition);
    root.rotation.set(0, -heading, 0, 'YXZ');
    root.rotateX(this.pitch);
    root.rotateZ(this.roll);
    this.model.body.rotation.set(0, 0, lean);
    this.model.animate(dt, this.forwardSpeed, s.steer);
  }

  dispose(): void {
    this.model.dispose();
  }
}
