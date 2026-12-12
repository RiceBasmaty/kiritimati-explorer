/**
 * The ocean: one displaced grid that follows the boat, warped so vertices
 * concentrate near the boat, snapped to its centre cell size so vertices never
 * "swim". Fog hides the edge. Colour by depth comes from the SeabedMap.
 */
import * as THREE from 'three';
import { WORLD } from '../config';
import { TAU } from '../core/math';
import type { QualityLevel } from '../core/Quality';
import { globalUniforms } from '../style/materials';
import { color } from '../style/palette';
import type { TimeOfDay } from '../style/timeOfDay';
import { MAX_WAVES, oceanFragmentShader, oceanVertexShader } from './oceanShader';
import type { SeabedMap } from './SeabedMap';
import { WAVE_CONSTANTS, waterHeight } from './waves';

/** Grid spacing at the centre relative to uniform: f(u) = a·u + (1 − a)·u³. */
// Centre spacing as in the Phase 1 1.8 km grid (0.3 there), on the 1:1 world's 30 km grid.
const GRID_CENTRE_DENSITY = (0.3 * 1800) / WORLD.OCEAN_SIZE;

function buildOceanGrid(size: number, segments: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const half = size / 2;
  const a = GRID_CENTRE_DENSITY;
  const warp = (v: number): number => {
    const u = Math.abs(v) / half;
    return Math.sign(v) * half * (a * u + (1 - a) * u * u * u);
  };
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, warp(pos.getX(i)), 0, warp(pos.getZ(i)));
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

export class Ocean {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly material: THREE.ShaderMaterial;
  private segments = 0;
  private cellSize = 1;
  private waveCount = MAX_WAVES;
  private amplitude = 1;
  private time = 0;
  /** Seabed map centre relative to the render origin (floating origin). */
  private readonly seabedRel = new THREE.Vector2();
  private focusX = 0;
  private focusZ = 0;

  constructor(quality: QualityLevel, tod: TimeOfDay, private readonly seabed: SeabedMap, sunDir: THREE.Vector3) {
    const waves = Array.from({ length: MAX_WAVES }, (_, i) => {
      const w = WAVE_CONSTANTS[i];
      return w ? new THREE.Vector4(w.dirX, w.dirZ, w.k, w.amplitude) : new THREE.Vector4();
    });
    this.material = new THREE.ShaderMaterial({
      name: 'ocean',
      vertexShader: oceanVertexShader,
      fragmentShader: oceanFragmentShader,
      fog: true,
      lights: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        THREE.UniformsLib.lights,
        {
          uWaveCount: { value: MAX_WAVES },
          uAmplitude: { value: 1 },
          uWaves: { value: waves },
          uPhases: { value: new Array<number>(MAX_WAVES).fill(0) },
          uFocus: { value: new THREE.Vector2() },
          uAmpTotal: { value: 1 },
          uDeep: { value: new THREE.Color() },
          uShallow: { value: new THREE.Color() },
          uSand: { value: new THREE.Color() },
          uFoam: { value: new THREE.Color() },
          uSky: { value: new THREE.Color() },
          uSkyTop: { value: new THREE.Color() },
          uSunColor: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3() },
          uShadowTint: { value: new THREE.Color() },
          uTime: { value: 0 },
          uSeabed: { value: null },
          uSeabedCenter: { value: new THREE.Vector2() },
          uSeabedSize: { value: 1 },
        },
      ]),
    });
    // Shared objects must not be cloned by UniformsUtils.merge.
    this.material.uniforms['uSunDir']!.value = sunDir;
    this.material.uniforms['uTime'] = globalUniforms.uTime;
    this.material.uniforms['uSeabedCenter']!.value = this.seabedRel;

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.name = 'ocean';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = -1;
    this.applyTimeOfDay(tod);
    this.setQuality(quality);
  }

  applyTimeOfDay(tod: TimeOfDay): void {
    const u = this.material.uniforms;
    (u['uDeep']!.value as THREE.Color).copy(color('deepWater'));
    (u['uShallow']!.value as THREE.Color).copy(color('shallowWater'));
    (u['uSand']!.value as THREE.Color).copy(color('sand'));
    (u['uFoam']!.value as THREE.Color).copy(color('foam'));
    (u['uSky']!.value as THREE.Color).copy(color(tod.skyHorizon));
    (u['uSkyTop']!.value as THREE.Color).copy(color(tod.skyTop));
    (u['uSunColor']!.value as THREE.Color).copy(color(tod.sunColor));
    (u['uShadowTint']!.value as THREE.Color).copy(color(tod.shadowTint));
  }

  setQuality(q: QualityLevel): void {
    this.waveCount = Math.min(q.waveCount, MAX_WAVES);
    this.material.uniforms['uWaveCount']!.value = this.waveCount;
    this.updateAmpTotal();
    if (q.oceanSegments !== this.segments) {
      this.segments = q.oceanSegments;
      const geo = buildOceanGrid(WORLD.OCEAN_SIZE, this.segments);
      this.cellSize = (WORLD.OCEAN_SIZE / this.segments) * GRID_CENTRE_DENSITY;
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
    }
  }

  /** 1 = open-ocean swell; lower in sheltered harbours. Smoothed by the caller. */
  setSwell(scale: number): void {
    this.amplitude = scale;
    this.material.uniforms['uAmplitude']!.value = scale;
    this.updateAmpTotal();
  }

  /**
   * Per frame. Positions are world metres (float64); the shader works relative
   * to the render origin (ox, oz), so the origin's wave phase k·(dir·O) is folded
   * into uPhases on the CPU in double precision.
   */
  update(time: number, focusX: number, focusZ: number, ox = 0, oz = 0): void {
    this.time = time;
    this.focusX = focusX;
    this.focusZ = focusZ;
    const u = this.material.uniforms;
    const phases = u['uPhases']!.value as number[];
    for (let i = 0; i < MAX_WAVES; i++) {
      const w = WAVE_CONSTANTS[i];
      phases[i] = w ? (((w.k * (w.speed * time - (w.dirX * ox + w.dirZ * oz))) % TAU) + TAU) % TAU : 0;
    }
    (u['uFocus']!.value as THREE.Vector2).set(focusX - ox, focusZ - oz);
    this.seabedRel.set(this.seabed.center.x - ox, this.seabed.center.y - oz);
    u['uSeabed']!.value = this.seabed.texture;
    u['uSeabedSize']!.value = this.seabed.size;
    this.mesh.position.set(Math.round(focusX / this.cellSize) * this.cellSize, 0, Math.round(focusZ / this.cellSize) * this.cellSize);
  }

  /** Re-sync the seabed centre after the seabed map re-rendered this frame. */
  syncSeabed(ox: number, oz: number): void {
    this.seabedRel.set(this.seabed.center.x - ox, this.seabed.center.y - oz);
  }

  /** Height of the visible water surface at (x, z), for buoyancy. */
  heightAt(x: number, z: number, time = this.time): number {
    const d = Math.hypot(x - this.focusX, z - this.focusZ);
    return waterHeight(x, z, time, this.waveCount, this.amplitude, d);
  }

  private updateAmpTotal(): void {
    let total = 0;
    for (let i = 0; i < this.waveCount; i++) total += WAVE_CONSTANTS[i]!.amplitude;
    this.material.uniforms['uAmpTotal']!.value = total * this.amplitude;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
