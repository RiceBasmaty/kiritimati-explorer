/**
 * Lighting rig: the sun as cascaded shadow maps fitted to the camera's view (three's CSM),
 * soft at the cascade seams, plus a hemisphere light (sky above, ground bounce below).
 * Driven by a TimeOfDay.
 *
 * Every lit material in the scene is adopted into the cascades (see `adopt`), so a material
 * never sees the cascade lights as several suns. The cascade lights live in a group that
 * cancels the floating origin while the scene renders.
 */
import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { globalUniforms } from '../style/materials';
import { color } from '../style/palette';
import { sunDirection, type TimeOfDay } from '../style/timeOfDay';

/** Shadows reach this far from the camera (m): past it, baked occlusion and haze carry depth. */
const SHADOW_FAR = 600;
/** Cascades at full quality; laptops use two (`setShadowMapSize`). */
const CASCADES = 3;

const LIT = [THREE.MeshLambertMaterial, THREE.MeshStandardMaterial, THREE.MeshPhysicalMaterial, THREE.MeshToonMaterial, THREE.MeshPhongMaterial];

export class Lighting {
  /** Kept for code that reads the sun's colour; it gives no light of its own (the cascades do). */
  readonly sun = new THREE.DirectionalLight();
  readonly hemi = new THREE.HemisphereLight();
  /**
   * The one real light near the player: follows whatever the player controls
   * (boat, 4x4, moped, on foot). Zero by day; dusk and night raise it. Vehicle
   * lamps only glow (packages load with lights: false).
   */
  readonly player = new THREE.PointLight(0xffe3ad, 0, 40, 1.6);
  /** Holds the cascade lights: offset by +origin during render so they stay in render space. */
  readonly csmRoot = new THREE.Group();
  private csm: CSM | null = null;
  private readonly dir = new THREE.Vector3();
  /** Each adopted material's own onBeforeCompile, and the cascade set it was adopted into. */
  private readonly adopted = new WeakMap<THREE.Material, { own: THREE.Material['onBeforeCompile']; gen: number }>();
  private gen = 0;
  private cascades = CASCADES;
  private camera: THREE.PerspectiveCamera | null = null;
  private mapSize = 2048;
  private cameraKey = '';
  private tod: TimeOfDay;

  constructor(private readonly scene: THREE.Scene, tod: TimeOfDay) {
    this.tod = tod;
    this.sun.name = 'sun';
    this.sun.intensity = 0;
    this.player.name = 'player-light';
    this.csmRoot.name = 'csm';
    scene.add(this.sun, this.hemi, this.player, this.csmRoot);
    this.apply(tod);
  }

  /** Start the cascades for the camera that renders the scene. */
  attachCamera(camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
    this.csm?.remove();
    this.csm?.dispose();
    this.gen++;
    this.cameraKey = '';
    this.csm = new CSM({
      camera,
      parent: this.csmRoot,
      cascades: this.cascades,
      maxFar: SHADOW_FAR,
      mode: 'practical',
      shadowMapSize: this.mapSize || 1024,
      shadowBias: -0.0002,
      lightDirection: this.dir.clone().negate(),
      lightIntensity: this.tod.sunIntensity,
      lightMargin: 300,
      lightFar: 1500,
    });
    this.csm.fade = true;
    this.apply(this.tod);
    this.setShadowMapSize(this.mapSize);
  }

  apply(tod: TimeOfDay): void {
    this.tod = tod;
    sunDirection(tod, this.dir);
    this.sun.color.copy(color(tod.sunColor));
    this.hemi.color.copy(color(tod.hemiSky));
    this.hemi.groundColor.copy(color(tod.hemiGround));
    this.hemi.intensity = tod.hemiIntensity;
    if (this.csm) {
      this.csm.lightDirection.copy(this.dir).negate();
      this.csm.lightIntensity = tod.sunIntensity;
      for (const l of this.csm.lights) {
        l.color.copy(color(tod.sunColor));
        l.intensity = tod.sunIntensity;
      }
    }
    globalUniforms.uShadowTint.value.copy(color(tod.shadowTint));
    globalUniforms.uShadowTintStrength.value = tod.shadowTintStrength;
    globalUniforms.uRimColor.value.copy(color(tod.sunColor));
    globalUniforms.uRimStrength.value = tod.rimStrength;
  }

  /**
   * Shadow map size per cascade; 0 disables shadows (the sun still lights). Maps of 1024 or
   * less (laptops) use two cascades: a third costs a full pass over every shadow caster.
   */
  setShadowMapSize(size: number): void {
    this.mapSize = size;
    const cascades = size > 0 && size <= 1024 ? 2 : CASCADES;
    if (cascades !== this.cascades) {
      this.cascades = cascades;
      if (this.camera) {
        this.attachCamera(this.camera);
        this.adoptMaterials();
        return;
      }
    }
    if (!this.csm) return;
    this.csm.lights.forEach((l, i) => {
      l.castShadow = size > 0;
      if (size > 0 && l.shadow.mapSize.x !== size) {
        l.shadow.mapSize.set(size, size);
        l.shadow.map?.dispose();
        l.shadow.map = null;
      }
      // Bias grows with each cascade's texel size: no acne at a low sun, no floating shadows near.
      l.shadow.normalBias = (this.cascades === 2 ? [0.06, 0.35] : [0.04, 0.12, 0.35])[i] ?? 0.5;
      l.shadow.radius = 2;
    });
    this.csm.shadowMapSize = Math.max(size, 256);
  }

  /** The camera's field of view, aspect or range changed: refit the cascade splits. */
  cameraChanged(): void {
    this.csm?.updateFrustums();
  }

  /** Keep the player light just above what the player controls. */
  followPlayer(x: number, y: number, z: number): void {
    this.player.position.set(x, y + 3, z);
  }

  /**
   * Before each render, with the scene shifted by −origin and the camera in render space:
   * adopt new materials and fit the cascades to the view.
   */
  beforeRender(originX: number, originZ: number): void {
    if (!this.csm) return;
    const c = this.csm.camera as THREE.PerspectiveCamera;
    const key = `${c.fov}:${c.aspect}:${c.near}:${c.far}`;
    if (key !== this.cameraKey) {
      this.cameraKey = key;
      this.csm.updateFrustums();
    }
    this.csmRoot.position.set(originX, 0, originZ);
    this.csmRoot.updateMatrixWorld(true);
    this.csm.update();
  }

  /** Adopt every lit material in the scene into the cascades (cheap; call now and then). */
  adoptMaterials(): void {
    if (!this.csm) return;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) this.adopt(mat);
    });
  }

  private adopt(m: THREE.Material): void {
    const was = this.adopted.get(m);
    if (was?.gen === this.gen || !LIT.some((k) => m instanceof k)) return;
    // Adopted into an older cascade set: start again from the material's own hook.
    const own = was ? was.own : m.onBeforeCompile;
    if (was) m.onBeforeCompile = own;
    this.adopted.set(m, { own, gen: this.gen });
    this.csm!.setupMaterial(m);
    const cascades = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      own.call(m, shader, renderer);
      cascades.call(m, shader, renderer);
    };
    m.needsUpdate = true;
  }
}
