/**
 * Foam wake: a ribbon that follows the stern's path. Points are dropped as
 * the boat moves; each widens and fades with age, and the shader breaks it
 * into streaky foam that is brightest at the V-shaped edges. One draw call,
 * no allocations after construction.
 */
import * as THREE from 'three';
import { globalUniforms } from '../style/materials';
import { color } from '../style/palette';

const MAX_POINTS = 140;
const LIFETIME = 5;
const SPACING = 0.9;

const vertex = /* glsl */ `
attribute float aAge;
attribute float aSide;
attribute float aStrength;
varying float vAge;
varying float vSide;
varying float vStrength;
varying vec2 vXZ;
#include <fog_pars_vertex>
void main() {
  vAge = aAge;
  vSide = aSide;
  vStrength = aStrength;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vXZ = wp.xz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragment = /* glsl */ `
uniform vec3 uFoam;
uniform float uTime;
varying float vAge;
varying float vSide;
varying float vStrength;
varying vec2 vXZ;
#include <fog_pars_fragment>
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
void main() {
  // Two crisp diverging lines at the edges, a faint churned centre.
  float edge = smoothstep(0.55, 0.85, abs(vSide)) * (1.0 - smoothstep(0.88, 1.0, abs(vSide)));
  float center = (1.0 - smoothstep(0.0, 0.35, abs(vSide))) * 0.45;
  float n = vnoise(vXZ * 1.3 + uTime * 0.3) * 0.6 + vnoise(vXZ * 3.1 - uTime * 0.5) * 0.4;
  float life = 1.0 - vAge;
  float foam = (edge * 0.85 + center * max(0.0, 1.0 - vAge * 2.5)) * life * life;
  foam *= smoothstep(0.35 + vAge * 0.35, 0.8, n + 0.2);
  float a = clamp(foam * vStrength, 0.0, 1.0);
  if (a < 0.01) discard;
  gl_FragColor = vec4(uFoam * 1.35, a);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

interface Point {
  x: number;
  z: number;
  sx: number;
  sz: number;
  age: number;
  strength: number;
}

export class WakeTrail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly points: Point[] = [];
  private readonly position = new Float32Array(MAX_POINTS * 2 * 3);
  private readonly age = new Float32Array(MAX_POINTS * 2);
  private readonly side = new Float32Array(MAX_POINTS * 2);
  private readonly strength = new Float32Array(MAX_POINTS * 2);
  private lastX = NaN;
  private lastZ = NaN;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAge', new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(this.side, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aStrength', new THREE.BufferAttribute(this.strength, 1).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < MAX_POINTS - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      name: 'wake',
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      fog: true,
      side: THREE.DoubleSide,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uFoam: { value: color('foam').clone() } }]),
    });
    mat.uniforms['uTime'] = globalUniforms.uTime;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'wake';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    g.setDrawRange(0, 0);
  }

  reset(): void {
    this.points.length = 0;
    this.lastX = NaN;
  }

  /**
   * @param sternX/sternZ stern position; sideX/sideZ starboard unit vector
   * @param speed boat speed (u/s)
   */
  update(dt: number, sternX: number, sternZ: number, sideX: number, sideZ: number, speed: number, heightAt: (x: number, z: number) => number): void {
    for (const p of this.points) p.age += dt / LIFETIME;
    while (this.points.length && this.points[0]!.age >= 1) this.points.shift();

    const moved = Math.hypot(sternX - this.lastX, sternZ - this.lastZ);
    if (Number.isNaN(this.lastX) || moved >= SPACING) {
      if (speed > 0.8 || this.points.length) {
        if (this.points.length >= MAX_POINTS - 1) this.points.shift();
        this.points.push({ x: sternX, z: sternZ, sx: sideX, sz: sideZ, age: 0, strength: Math.min(1, speed / 9) });
      }
      this.lastX = sternX;
      this.lastZ = sternZ;
    }

    // Newest point first, plus the live stern position so the ribbon reaches the boat.
    const n = this.points.length;
    const count = n + 1;
    for (let i = 0; i < count; i++) {
      const p = i === 0 ? { x: sternX, z: sternZ, sx: sideX, sz: sideZ, age: 0, strength: Math.min(1, speed / 9) } : this.points[n - i]!;
      const w = 0.7 + p.age * 3.8;
      const y = heightAt(p.x, p.z) + 0.05;
      for (const [k, s] of [[0, -1], [1, 1]] as const) {
        const v = i * 2 + k;
        this.position[v * 3] = p.x + p.sx * w * s;
        this.position[v * 3 + 1] = y;
        this.position[v * 3 + 2] = p.z + p.sz * w * s;
        this.age[v] = p.age;
        this.side[v] = s;
        this.strength[v] = p.strength;
      }
    }
    const g = this.mesh.geometry;
    for (const name of ['position', 'aAge', 'aSide', 'aStrength']) g.getAttribute(name).needsUpdate = true;
    g.setDrawRange(0, Math.max(0, count - 1) * 6);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
