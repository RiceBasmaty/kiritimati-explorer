/**
 * Types for the delivered vehicles package (src/packages/vehicles-for-game/vehicles/vehicles.js, v2).
 * Written from its README, manifest and code; the package itself is never edited.
 * Axes: front +Z, left +X, origin on the ground between the wheels, metres.
 */
import type * as THREE from 'three';

export type VehicleType = 'Moped' | 'Jeep' | 'Hatch' | 'Sedan' | 'Ute' | 'Van' | 'Bus';
type V3 = [number, number, number];

export interface VehicleInfo {
  /** 2 for the moped; absent on four-wheelers. */
  wheels?: number;
  wheelRadius: number;
  wheelWidth: number;
  /** Centre line to wheel centre (half the full track). */
  track: number;
  frontAxle: number;
  rearAxle: number;
  wheelBase: number;
  parts: string[];
  width: number;
  height: number;
  length: number;
  bodyWidth: number;
  bodyHeight: number;
  bodyLength: number;
  bodyCentre: number;
  drive: { topSpeed: number; power: number; reverseSpeed: number };
  collision: { shape: 'box'; centre: V3; size: V3 };
  rider?: { seat: V3; feet: [V3, V3]; hands: [V3, V3]; passengerSeat: V3; passengerFeet: [V3, V3] };
}

export interface VehicleAnimateInput {
  /** m/s along the vehicle, minus is reverse. */
  speed: number;
  /** Front wheel angle in radians, plus is left. */
  steer: number;
  acceleration?: number;
  /** m/s², plus towards the vehicle's left. */
  sideForce?: number;
  brake?: boolean;
}

export interface PackageVehicle {
  readonly type: VehicleType;
  readonly object: THREE.Object3D;
  /** Leans and pitches inside `object`; attach riders here. */
  readonly chassis: THREE.Object3D;
  readonly info: VehicleInfo;
  readonly materials: Record<string, THREE.MeshLambertMaterial>;
  readonly paints: Record<string, [string, string]>;
  readonly parts: string[];
  readonly collision: THREE.BufferGeometry;
  speed: number;
  readonly lights: boolean;
  readonly detail: number;
  readonly parked: boolean;
  setPaint(name: string | [string, string]): void;
  setPart(name: string, on: boolean): void;
  hasPart(name: string): boolean;
  setLights(on: boolean): void;
  setParked(on: boolean): void;
  setDetail(level: 0 | 1 | 2): void;
  updateDetail(camera: THREE.Camera, distances?: [number, number]): number;
  animate(dt: number, input: VehicleAnimateInput): void;
}

export interface Fleet {
  readonly types: VehicleType[];
  spawn(type: VehicleType, paint?: string, opts?: { lights?: boolean }): PackageVehicle;
}

export const PAINTS: Record<VehicleType, Record<string, [string, string]>>;
export const DETAIL: Record<string, [number, number]>;
export function loadVehicles(opts: {
  mopedUrl?: string | null;
  jeepUrl?: string | null;
  fleetUrl?: string | null;
  patch?: ((shader: THREE.WebGLProgramParametersWithUniforms) => void) | null;
  lights?: boolean;
}): Promise<Fleet>;
