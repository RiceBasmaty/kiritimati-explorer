/**
 * Seabed height map. Renders every terrain mesh (SEABED_LAYER) from above into
 * a small texture around the boat, encoding height. The ocean shader samples
 * it to get water depth, which drives turquoise shallows, reef colour and the
 * shore foam line for any island shape. Re-rendered only when islands change
 * or the boat moves far from the last centre.
 */
import * as THREE from 'three';
import { SEABED_LAYER } from '../kit/terrain';

export const SEABED_MIN = -12;
export const SEABED_RANGE = 16;

const material = new THREE.ShaderMaterial({
  name: 'seabed-height',
  vertexShader: /* glsl */ `
    varying float vY;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vY = wp.y;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */ `
    varying float vY;
    void main() { gl_FragColor = vec4(clamp((vY - (${SEABED_MIN.toFixed(1)})) / ${SEABED_RANGE.toFixed(1)}, 0.0, 1.0), 0.0, 0.0, 1.0); }`,
  side: THREE.DoubleSide,
});

export class SeabedMap {
  size: number;
  readonly center = new THREE.Vector2(1e9, 1e9);
  private target: THREE.WebGLRenderTarget;
  private readonly camera: THREE.OrthographicCamera;
  private dirty = true;

  constructor(size = 1700, resolution = 512) {
    this.size = size;
    this.target = this.createTarget(resolution);
    const h = size / 2;
    this.camera = new THREE.OrthographicCamera(-h, h, h, -h, 1, 400);
    this.camera.up.set(0, 0, -1); // texture "up" = north
    this.camera.layers.set(SEABED_LAYER);
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }

  private createTarget(res: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(res, res, { depthBuffer: true, type: THREE.UnsignedByteType });
    t.texture.minFilter = THREE.LinearFilter;
    t.texture.magFilter = THREE.LinearFilter;
    t.texture.generateMipmaps = false;
    t.texture.name = 'seabed';
    return t;
  }

  setResolution(res: number): void {
    if (this.target.width === res) return;
    this.target.dispose();
    this.target = this.createTarget(res);
    this.dirty = true;
  }

  /** Change the covered square (world units); photo mode widens it for overhead views. */
  setSize(size: number): void {
    const h = (this.size = size) / 2;
    Object.assign(this.camera, { left: -h, right: h, top: h, bottom: -h });
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  invalidate(): void {
    this.dirty = true;
  }

  /** Returns true if it re-rendered (callers must re-bind the texture). */
  /** Call while the scene is shifted by the render origin (ox, oz); focus is in world metres. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, focusX: number, focusZ: number, ox = 0, oz = 0): boolean {
    const moved = Math.hypot(focusX - this.center.x, focusZ - this.center.y) > this.size * 0.2;
    if (!this.dirty && !moved) return false;
    this.dirty = false;
    this.center.set(Math.round(focusX), Math.round(focusZ));
    this.camera.position.set(this.center.x - ox, 200, this.center.y - oz);
    this.camera.lookAt(this.center.x - ox, 0, this.center.y - oz);
    this.camera.updateMatrixWorld();

    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    const prevShadow = renderer.shadowMap.autoUpdate;
    scene.overrideMaterial = material;
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.shadowMap.autoUpdate = prevShadow;
    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
    return true;
  }

  dispose(): void {
    this.target.dispose();
  }
}
