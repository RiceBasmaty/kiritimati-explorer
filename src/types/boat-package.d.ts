/**
 * Types for the delivered boat package (src/packages/boat-for-game/boat/boat.js, v2).
 * Written from its README and code; the package itself is never edited.
 * Axes: bow +Z, port +X, waterline y = 0, metres.
 */
import type * as THREE from 'three';

export interface BoatAnimateInput {
  /** m/s forward; drives the wake. */
  speed: number;
  /** Rudder −1..1, plus turns to port (left). */
  steer: number;
  /** m/s² along the boat. */
  acceleration?: number;
  /** m/s², plus pushes towards port. 5 = full lean (17°). */
  sideForce?: number;
  /** 0 lowered .. 1 raised. */
  sails?: number;
  /** angle: direction the wind blows towards, radians around Y, 0 = +Z. */
  wind?: { angle: number; strength: number };
  /** Water surface height; must be the same wave function as the visible sea. */
  height?: (x: number, z: number) => number;
  ride?: boolean;
}

export interface BoatInfo {
  length: number;
  hullLength: number;
  beam: number;
  draft: number;
  mastHeight: number;
  parts: string[];
  collision: { shape: 'convex hull'; points: Array<[number, number, number]> };
}

export interface PackageBoat {
  readonly object: THREE.Object3D;
  readonly wake: THREE.Mesh;
  readonly info: BoatInfo;
  readonly materials: Record<string, THREE.MeshLambertMaterial>;
  readonly collision: THREE.BufferGeometry;
  readonly detail: number;
  speed: number;
  readonly sails: number;
  readonly power: number;
  readonly luffing: boolean;
  readonly heel: number;
  setDetail(level: 0 | 1 | 2): void;
  updateDetail(camera: THREE.Camera, distances?: [number, number]): number;
  setHull(name: string | [string, string]): void;
  setSails(name: string | [string, string]): void;
  setPart(name: string, on: boolean): void;
  hasPart(name: string): boolean;
  setLantern(v: number): void;
  setFoam(colour: string): void;
  clearWake(): void;
  animate(dt: number, input: BoatAnimateInput): void;
}

export const HULLS: Record<string, [string, string]>;
export const SAILS: Record<string, [string, string]>;
export const DETAIL: [number, number];
export function createBoat(opts: { url: string; patch?: ((shader: THREE.WebGLProgramParametersWithUniforms) => void) | null; topSpeed?: number; lights?: boolean }): Promise<PackageBoat>;
