/**
 * Lighting rig: one directional sun with soft shadows in a box that follows the
 * camera focus (snapped to shadow texels to stop shimmering), plus a
 * hemisphere light (sky above, sea bounce below). Driven by a TimeOfDay.
 */
import * as THREE from 'three';
import { globalUniforms } from '../style/materials';
import { color } from '../style/palette';
import { sunDirection, type TimeOfDay } from '../style/timeOfDay';

export class Lighting {
  readonly sun = new THREE.DirectionalLight();
  readonly hemi = new THREE.HemisphereLight();
  /**
   * The one real light near the player: follows whatever the player controls
   * (boat, 4x4, moped, on foot). Zero by day; dusk and night raise it. Vehicle
   * lamps only glow (packages load with lights: false).
   */
  readonly player = new THREE.PointLight(0xffe3ad, 0, 40, 1.6);
  private readonly dir = new THREE.Vector3();
  private shadowExtent = 70;

  constructor(scene: THREE.Scene, tod: TimeOfDay) {
    this.sun.name = 'sun';
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.35;
    this.sun.shadow.radius = 1.2;
    this.player.name = 'player-light';
    scene.add(this.sun, this.sun.target, this.hemi, this.player);
    this.apply(tod);
  }

  apply(tod: TimeOfDay): void {
    sunDirection(tod, this.dir);
    this.sun.color.copy(color(tod.sunColor));
    this.sun.intensity = tod.sunIntensity;
    this.hemi.color.copy(color(tod.hemiSky));
    this.hemi.groundColor.copy(color(tod.hemiGround));
    this.hemi.intensity = tod.hemiIntensity;
    globalUniforms.uShadowTint.value.copy(color(tod.shadowTint));
    globalUniforms.uShadowTintStrength.value = tod.shadowTintStrength;
    globalUniforms.uRimColor.value.copy(color(tod.sunColor));
    globalUniforms.uRimStrength.value = tod.rimStrength;
  }

  /** 0 disables shadows. */
  setShadowMapSize(size: number, extent = 70): void {
    this.sun.castShadow = size > 0;
    this.shadowExtent = extent;
    if (size > 0 && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    const cam = this.sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 1;
    cam.far = 400;
    cam.updateProjectionMatrix();
  }

  /** Centre the shadow box on the focus point. */
  /** Keep the player light just above and ahead of what the player controls. */
  followPlayer(x: number, y: number, z: number): void {
    this.player.position.set(x, y + 3, z);
  }

  follow(focus: THREE.Vector3): void {
    const texel = (this.shadowExtent * 2) / Math.max(this.sun.shadow.mapSize.x, 1);
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.dir.x * 200, this.dir.y * 200, fz + this.dir.z * 200);
    this.sun.target.updateMatrixWorld();
  }
}
