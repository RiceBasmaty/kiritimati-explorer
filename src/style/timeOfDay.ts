/**
 * Time-of-day presets. One object drives sun angle, light colours and
 * intensities, sky, fog and grading together, so the mood is always coherent.
 * The Phase 5 sunrise will interpolate between presets.
 */
import * as THREE from 'three';
import { DEG } from '../core/math';
import type { Token } from './palette';

export interface TimeOfDay {
  name: string;
  /** Degrees above the horizon. */
  sunElevationDeg: number;
  /** Compass bearing of the sun (0 = north, 90 = east). */
  sunAzimuthDeg: number;
  sunColor: Token;
  sunIntensity: number;
  hemiSky: Token;
  hemiGround: Token;
  hemiIntensity: number;
  skyTop: Token;
  skyHorizon: Token;
  /** Fog distances (metres; far ≈ WORLD.SIGHTING_RANGE so places emerge as they are sighted). Fog colour is always the sky horizon. */
  fogNear: number;
  fogFar: number;
  shadowTint: Token;
  /** 0–1: how strongly shaded areas lean toward the shadow tint. */
  shadowTintStrength: number;
  rimStrength: number;
  /** Clouds: base cover 0 (clear) – 1 (overcast). */
  cloudCover: number;
}

export const GOLDEN_HOUR: TimeOfDay = {
  name: 'golden-hour',
  sunElevationDeg: 16,
  sunAzimuthDeg: 292,
  sunColor: 'sun',
  sunIntensity: 2.1,
  hemiSky: 'glass',
  hemiGround: 'sand',
  hemiIntensity: 1.5,
  skyTop: 'skyTop',
  skyHorizon: 'skyHorizon',
  fogNear: 1200,
  fogFar: 9000,
  shadowTint: 'shadowTint',
  shadowTintStrength: 0.45,
  rimStrength: 0.35,
  cloudCover: 0.45,
};

/**
 * Bright, warm afternoon: the default look (cosy, high-key, lavender shadows;
 * see docs/AUDIT-AND-PLAN.md §3.5). Sun in the north-west, as in the southern
 * hemisphere in the afternoon.
 */
export const AFTERNOON: TimeOfDay = {
  name: 'afternoon',
  sunElevationDeg: 36,
  sunAzimuthDeg: 305,
  sunColor: 'sun',
  sunIntensity: 2.3,
  hemiSky: 'skyHorizon',
  hemiGround: 'sand',
  hemiIntensity: 1.8,
  skyTop: 'skyTop',
  skyHorizon: 'skyHorizon',
  fogNear: 900,
  fogFar: 9000,
  shadowTint: 'shadowTint',
  shadowTintStrength: 0.42,
  rimStrength: 0.25,
  cloudCover: 0.35,
};

export const PRESETS: readonly TimeOfDay[] = [AFTERNOON, GOLDEN_HOUR];

/** Unit vector pointing from the scene toward the sun. */
export function sunDirection(tod: TimeOfDay, out = new THREE.Vector3()): THREE.Vector3 {
  const el = tod.sunElevationDeg * DEG;
  const az = tod.sunAzimuthDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}
