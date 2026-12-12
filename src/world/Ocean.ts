/**
 * The ocean: one displaced grid that follows the camera focus, snapped to its
 * own cell size so vertices never "swim" as the boat moves. Fog hides the edge.
 */
import * as THREE from 'three';
import { WORLD } from '../config';
import { TAU } from '../core/math';
import type { QualityLevel } from '../core/Quality';
import { PALETTE } from '../kit/palette';
import { MAX_SHALLOWS, MAX_WAVES, oceanFragmentShader, oceanVertexShader } from './oceanShader';
import { WAVE_CONSTANTS, waterHeight } from './waves';

export interface Shallow {
  x: number;
  z: number;
  radius: number;
}

export class Ocean {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly material: THREE.ShaderMaterial;
  private segments = 0;
  private cellSize = 1;
  private waveCount = MAX_WAVES;
  private amplitude = 1;
  private time = 0;

  constructor(sunDirection: THREE.Vector3, quality: QualityLevel) {
    const waves = Array.from({ length: MAX_WAVES }, (_, i) => {
      const w = WAVE_CONSTANTS[i];
      return w ? new THREE.Vector4(w.dirX, w.dirZ, w.k, w.amplitude) : new THREE.Vector4();
    });

    this.material = new THREE.ShaderMaterial({
      name: 'ocean',
      vertexShader: oceanVertexShader,
      fragmentShader: oceanFragmentShader,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uWaveCount: { value: MAX_WAVES },
          uAmplitude: { value: 1 },
          uWaves: { value: waves },
          uPhases: { value: new Array<number>(MAX_WAVES).fill(0) },
          uAmpTotal: { value: 1 },
          uDeep: { value: new THREE.Color(PALETTE.waterDeep) },
          uMid: { value: new THREE.Color(PALETTE.waterMid) },
          uShallow: { value: new THREE.Color(PALETTE.waterShallow) },
          uFoam: { value: new THREE.Color(PALETTE.foam) },
          uSky: { value: new THREE.Color(PALETTE.skyHorizon) },
          uSunColor: { value: new THREE.Color(PALETTE.sun) },
          uSunDir: { value: sunDirection.clone().normalize() },
          uShallows: { value: Array.from({ length: MAX_SHALLOWS }, () => new THREE.Vector3()) },
          uShallowCount: { value: 0 },
        },
      ]),
    });

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.name = 'ocean';
    this.mesh.frustumCulled = false; // vertices are displaced in the shader
    this.mesh.renderOrder = -1;
    this.setQuality(quality);
  }

  setQuality(q: QualityLevel): void {
    this.waveCount = Math.min(q.waveCount, MAX_WAVES);
    this.material.uniforms['uWaveCount']!.value = this.waveCount;
    this.updateAmpTotal();
    if (q.oceanSegments !== this.segments) {
      this.segments = q.oceanSegments;
      this.cellSize = WORLD.OCEAN_SIZE / this.segments;
      const geo = new THREE.PlaneGeometry(WORLD.OCEAN_SIZE, WORLD.OCEAN_SIZE, this.segments, this.segments);
      geo.rotateX(-Math.PI / 2);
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

  setShallows(list: readonly Shallow[]): void {
    const arr = this.material.uniforms['uShallows']!.value as THREE.Vector3[];
    const n = Math.min(list.length, MAX_SHALLOWS);
    for (let i = 0; i < n; i++) arr[i]!.set(list[i]!.x, list[i]!.z, list[i]!.radius);
    this.material.uniforms['uShallowCount']!.value = n;
  }

  update(time: number, focusX: number, focusZ: number): void {
    this.time = time;
    const phases = this.material.uniforms['uPhases']!.value as number[];
    for (let i = 0; i < MAX_WAVES; i++) {
      const w = WAVE_CONSTANTS[i];
      phases[i] = w ? (w.k * w.speed * time) % TAU : 0;
    }
    this.mesh.position.set(
      Math.round(focusX / this.cellSize) * this.cellSize,
      0,
      Math.round(focusZ / this.cellSize) * this.cellSize,
    );
  }

  /** Height of the visible water surface at (x, z), for buoyancy. */
  heightAt(x: number, z: number, time = this.time): number {
    return waterHeight(x, z, time, this.waveCount, this.amplitude);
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
