/**
 * Third-person chase camera for sailing.
 * Lags smoothly behind the boat's heading, looks a little ahead along the
 * velocity, eases out as speed builds, shares a little of the boat's roll,
 * can be orbited with a mouse drag (recentres after a pause) and zoomed with
 * the wheel or +/-. Never dips below the water. A fixed `override` pose is
 * used by photo mode (screenshot presets).
 */
import { settings } from '../core/Settings';
import * as THREE from 'three';
import { CAMERA } from '../config';
import { clamp, damp, dampAngle } from '../core/math';

export interface CameraPose {
  position: THREE.Vector3Like;
  target: THREE.Vector3Like;
  fov?: number;
  /** Camera up vector (default +y); needed for a straight-down view. */
  up?: THREE.Vector3Like;
  /** Far clip plane override (default 20000 m). */
  far?: number;
}

/** How the camera frames what it follows (the boat by default; the car is smaller and nearer the ground). */
export interface CameraProfile {
  distance: number;
  min: number;
  max: number;
  /** Look-at point above the followed object (m). */
  focusHeight: number;
  heightRatio: number;
  /** Extra distance per m/s of speed. */
  speedZoom: number;
  lookAhead: number;
}

export const BOAT_CAMERA: CameraProfile = {
  distance: CAMERA.DISTANCE,
  min: CAMERA.MIN_DISTANCE,
  max: CAMERA.MAX_DISTANCE,
  focusHeight: 3,
  heightRatio: CAMERA.HEIGHT_RATIO,
  speedZoom: CAMERA.SPEED_ZOOM,
  lookAhead: CAMERA.LOOK_AHEAD_S,
};

export const CAR_CAMERA: CameraProfile = {
  distance: 9.5,
  min: 5,
  max: 32,
  focusHeight: 1.5,
  heightRatio: 0.3,
  speedZoom: 0.1,
  lookAhead: 0.25,
};

/** On foot: close behind the shoulders, a little above head height. */
export const FOOT_CAMERA: CameraProfile = {
  distance: 5.5,
  min: 2.5,
  max: 20,
  focusHeight: 1.6,
  heightRatio: 0.28,
  speedZoom: 0.1,
  lookAhead: 0.2,
};

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  override: CameraPose | null = null;
  private yaw = 0;
  private orbitOffset = 0;
  private pitchOffset = 0;
  private profile: CameraProfile = BOAT_CAMERA;
  private distance: number = CAMERA.DISTANCE;
  private targetDistance: number = CAMERA.DISTANCE;
  private roll = 0;
  private sinceDrag = Infinity;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly focus = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private initialised = false;

  constructor(private readonly dom: HTMLElement) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.FOV, 1, 0.5, 20000);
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
    // Default: drag right → view turns right. Either axis can be reversed in settings.
    const sx = settings.get('invertLookX') ? -1 : 1;
    const sy = settings.get('invertLookY') ? -1 : 1;
    this.orbitOffset += (e.clientX - this.lastX) * 0.006 * sx;
    this.pitchOffset = clamp(this.pitchOffset + (e.clientY - this.lastY) * 0.004 * sy, -0.25, 0.8);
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
    this.targetDistance = clamp(this.targetDistance * (1 + direction * 0.12), this.profile.min, this.profile.max);
  }

  /** Jump to the framing next frame instead of easing (teleports, photo mode). */
  snap(): void {
    this.initialised = false;
    this.distance = this.targetDistance;
  }

  /** Switch framing (boat ↔ car). The camera eases to the new distance. */
  setProfile(p: CameraProfile, snapYaw?: number): void {
    if (p === this.profile) return;
    this.profile = p;
    this.targetDistance = p.distance;
    if (snapYaw !== undefined) this.yaw = snapYaw;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Orbit offsets (radians) for scripted shots; pauses auto-recentre. */
  setOrbit(yawOffset: number, pitchOffset: number, distance?: number): void {
    this.orbitOffset = yawOffset;
    this.pitchOffset = pitchOffset;
    this.sinceDrag = -1e9;
    if (distance) this.targetDistance = this.distance = distance;
  }

  update(dt: number, target: THREE.Vector3, heading: number, vx: number, vz: number, boatRoll: number, waterAt: (x: number, z: number) => number): void {
    if (this.override) {
      const o = this.override;
      this.camera.position.set(o.position.x, o.position.y, o.position.z);
      if (o.up) this.camera.up.set(o.up.x, o.up.y, o.up.z);
      else this.camera.up.set(0, 1, 0);
      this.camera.lookAt(o.target.x, o.target.y, o.target.z);
      const far = o.far ?? 20000;
      if ((o.fov && this.camera.fov !== o.fov) || this.camera.far !== far) {
        if (o.fov) this.camera.fov = o.fov;
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    if (this.camera.fov !== CAMERA.FOV) {
      this.camera.fov = CAMERA.FOV;
      this.camera.updateProjectionMatrix();
    }
    if (!this.initialised) this.yaw = heading;
    this.yaw = dampAngle(this.yaw, heading, CAMERA.YAW_FOLLOW, dt);
    if (!this.dragging) {
      this.sinceDrag += dt;
      if (this.sinceDrag > CAMERA.RECENTER_DELAY_S) {
        this.orbitOffset = damp(this.orbitOffset, 0, 1.5, dt);
        this.pitchOffset = damp(this.pitchOffset, 0, 1.5, dt);
      }
    }
    const speed = Math.hypot(vx, vz);
    const pr = this.profile;
    this.distance = damp(this.distance, this.targetDistance + speed * pr.speedZoom, 2.5, dt);

    this.focus.set(target.x + vx * pr.lookAhead, target.y + pr.focusHeight, target.z + vz * pr.lookAhead);
    const yaw = this.yaw + this.orbitOffset;
    const elevation = Math.atan(pr.heightRatio) + this.pitchOffset;
    const horiz = Math.cos(elevation) * this.distance;
    this.desired.set(this.focus.x - Math.sin(yaw) * horiz, this.focus.y + Math.sin(elevation) * this.distance, this.focus.z + Math.cos(yaw) * horiz);
    const minY = waterAt(this.desired.x, this.desired.z) + 1.5;
    if (this.desired.y < minY) this.desired.y = minY;

    const k = this.initialised ? 1 - Math.exp(-CAMERA.POSITION_FOLLOW * dt) : 1;
    this.initialised = true;
    this.camera.position.lerp(this.desired, k);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.focus);
    this.roll = damp(this.roll, boatRoll * CAMERA.ROLL_SHARE, 3, dt);
    this.camera.rotateZ(this.roll);
  }

  dispose(): void {
    this.dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointermove', this.onMove);
    this.dom.removeEventListener('wheel', this.onWheel);
  }
}
