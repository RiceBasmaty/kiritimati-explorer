/**
 * Third-person chase camera for sailing.
 * Swings smoothly behind the boat's heading, looks a little ahead along the
 * velocity, can be orbited with a mouse drag (recentres after a pause) and
 * zoomed with the wheel or +/-. Never dips below the water.
 */
import * as THREE from 'three';
import { CAMERA } from '../config';
import { clamp, damp, dampAngle } from '../core/math';

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private orbitOffset = 0;
  private pitchOffset = 0;
  private distance: number = CAMERA.DISTANCE;
  private targetDistance: number = CAMERA.DISTANCE;
  private sinceDrag = Infinity;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly focus = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private initialised = false;

  constructor(private readonly dom: HTMLElement) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.FOV, 1, 0.5, 2500);
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointermove', this.onMove);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 2) return;
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };

  private readonly onUp = (): void => {
    this.dragging = false;
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.orbitOffset -= (e.clientX - this.lastX) * 0.006;
    this.pitchOffset = clamp(this.pitchOffset + (e.clientY - this.lastY) * 0.004, -0.25, 0.7);
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.sinceDrag = 0;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoom(Math.sign(e.deltaY));
  };

  /** +1 zooms out, -1 zooms in. */
  zoom(direction: number): void {
    this.targetDistance = clamp(this.targetDistance * (1 + direction * 0.12), CAMERA.MIN_DISTANCE, CAMERA.MAX_DISTANCE);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, target: THREE.Vector3, heading: number, vx: number, vz: number, waterAt: (x: number, z: number) => number): void {
    if (!this.initialised) {
      this.yaw = heading;
      this.initialised = true;
    }
    this.yaw = dampAngle(this.yaw, heading, CAMERA.YAW_FOLLOW, dt);
    if (!this.dragging) {
      this.sinceDrag += dt;
      if (this.sinceDrag > CAMERA.RECENTER_DELAY_S) {
        this.orbitOffset = damp(this.orbitOffset, 0, 1.5, dt);
        this.pitchOffset = damp(this.pitchOffset, 0, 1.5, dt);
      }
    }
    this.distance = damp(this.distance, this.targetDistance, 5, dt);

    this.focus.set(target.x + vx * CAMERA.LOOK_AHEAD_S, target.y + 2.5, target.z + vz * CAMERA.LOOK_AHEAD_S);

    const yaw = this.yaw + this.orbitOffset;
    const elevation = Math.atan(CAMERA.HEIGHT_RATIO) + this.pitchOffset;
    const horiz = Math.cos(elevation) * this.distance;
    // Behind the boat = opposite of its heading vector (sin h, -cos h).
    this.desired.set(
      this.focus.x - Math.sin(yaw) * horiz,
      this.focus.y + Math.sin(elevation) * this.distance,
      this.focus.z + Math.cos(yaw) * horiz,
    );
    const minY = waterAt(this.desired.x, this.desired.z) + 1.5;
    if (this.desired.y < minY) this.desired.y = minY;

    const k = 1 - Math.exp(-CAMERA.POSITION_FOLLOW * dt);
    this.camera.position.lerp(this.desired, this.initialised && this.camera.position.lengthSq() > 0 ? k : 1);
    this.camera.lookAt(this.focus);
  }

  dispose(): void {
    this.dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointermove', this.onMove);
    this.dom.removeEventListener('wheel', this.onWheel);
  }
}
