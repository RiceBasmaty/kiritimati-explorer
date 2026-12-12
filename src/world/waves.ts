/**
 * Gerstner wave set, shared by the GPU (ocean vertex shader) and the CPU
 * (boat buoyancy). Both evaluate the exact same formula with the same
 * parameters, so the boat always sits on the water you see.
 */
import { DEG } from '../core/math';

export interface Wave {
  /** Direction of travel as a compass heading (0 = toward north/-z). */
  headingDeg: number;
  wavelength: number;
  /** 0–1. Sum across waves should stay < 1 or crests loop over themselves. */
  steepness: number;
}

/** Ordered largest first: lower quality levels use a prefix of this list. */
export const WAVES: readonly Wave[] = [
  // Trade-wind swell rolling west-north-west (SE trades).
  { headingDeg: 292, wavelength: 52, steepness: 0.09 },
  { headingDeg: 270, wavelength: 27, steepness: 0.08 },
  { headingDeg: 318, wavelength: 15, steepness: 0.07 },
  { headingDeg: 245, wavelength: 8, steepness: 0.06 },
];

const GRAVITY = 9.8;

/** Precomputed per-wave constants, packed for both CPU and GPU use. */
export interface WaveConstants {
  dirX: number;
  dirZ: number;
  k: number;
  speed: number;
  amplitude: number;
}

export function waveConstants(w: Wave): WaveConstants {
  const h = w.headingDeg * DEG;
  const k = (2 * Math.PI) / w.wavelength;
  return {
    dirX: Math.sin(h),
    dirZ: -Math.cos(h),
    k,
    speed: Math.sqrt(GRAVITY / k), // deep-water dispersion
    amplitude: w.steepness / k,
  };
}

export const WAVE_CONSTANTS: readonly WaveConstants[] = WAVES.map(waveConstants);

/** Gerstner displacement of the undisturbed surface point (x, z). */
export function gerstnerDisplacement(
  x: number,
  z: number,
  time: number,
  waveCount: number,
  amplitudeScale: number,
  out = { x: 0, y: 0, z: 0 },
): { x: number; y: number; z: number } {
  out.x = 0;
  out.y = 0;
  out.z = 0;
  const n = Math.min(waveCount, WAVE_CONSTANTS.length);
  for (let i = 0; i < n; i++) {
    const w = WAVE_CONSTANTS[i]!;
    const f = w.k * (w.dirX * x + w.dirZ * z - w.speed * time);
    const a = w.amplitude * amplitudeScale;
    const c = Math.cos(f);
    out.x += w.dirX * a * c;
    out.z += w.dirZ * a * c;
    out.y += a * Math.sin(f);
  }
  return out;
}

const tmp = { x: 0, y: 0, z: 0 };

/**
 * Water height at a world position. Gerstner waves move points sideways, so we
 * invert the horizontal displacement with two fixed-point iterations (plenty at
 * these steepness values: error is millimetres).
 */
export function waterHeight(x: number, z: number, time: number, waveCount: number, amplitudeScale: number): number {
  let sx = x;
  let sz = z;
  for (let i = 0; i < 2; i++) {
    gerstnerDisplacement(sx, sz, time, waveCount, amplitudeScale, tmp);
    sx = x - tmp.x;
    sz = z - tmp.z;
  }
  return gerstnerDisplacement(sx, sz, time, waveCount, amplitudeScale, tmp).y;
}
