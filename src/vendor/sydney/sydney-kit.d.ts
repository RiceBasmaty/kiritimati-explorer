/**
 * Types for the vendored Sydney building kit (sydney-kit.js, unchanged from
 * the supplied package; see KIT-README.md). Only what the game uses.
 */
import type * as THREE from 'three';

export interface KitBuilding {
  type: string;
  /** [x, y, z] in the parent's frame. */
  at: [number, number, number];
  /** Degrees about +Y. The model's front faces +Z before turning. */
  turn?: number;
  floors?: number;
  top?: string;
  palette?: string;
  add?: string[];
  bays?: number;
  /** Uniform scale (kit unit → parent unit). */
  scale?: number;
  /** Extra vertical scale on top of `scale`. */
  stretch?: number;
  seed?: number;
}

export type KitPlantRow = [type: string, x: number, y: number, z: number, turn: number, scale: number, palette: string];

export interface KitPart {
  geometry: THREE.BufferGeometry;
  height: number;
  triangles: number;
}

/** A group whose `userData.update(camera)` must run every frame; returns true when instances changed. */
export type KitLodGroup = THREE.Group & { userData: { update: (camera: THREE.Camera) => boolean } };

export interface SydneyKit {
  parts: Record<string, KitPart>;
  night: { value: number };
  solid: THREE.Material;
  leafy: THREE.Material;
  setNight(v: number): void;
  stats(b: KitBuilding): { pieces: number; triangles: number };
  build(layout: KitBuilding[]): THREE.Group & { userData: { dispose: () => void } };
  city(layout: KitBuilding[], opts?: { detail?: number }): KitLodGroup;
  field(rows: KitPlantRow[], opts?: { far?: number; limit?: number; cast?: boolean }): KitLodGroup;
}

export const PALETTES: Record<string, Record<string, string[]>>;
export const RECIPES: Record<string, { floors?: [number, number]; tops?: string[]; top?: string; adds?: string[]; bays?: [number, number] }>;

export function createSydneyKit(opts: {
  modelUrl: string | string[];
  patch?: (shader: THREE.WebGLProgramParametersWithUniforms) => unknown;
  time?: { value: number };
  sunDir?: { value: THREE.Vector3 };
  sunColour?: { value: THREE.Color };
}): Promise<SydneyKit>;
