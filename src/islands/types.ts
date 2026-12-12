/**
 * Contract between the world and an island module.
 *
 * An island module builds its scene around the local origin; the loader places
 * it at the place's `gamePos`. Everything an island needs comes from
 * `places.json` plus its own module, so adding a place never touches engine code.
 */
import type * as THREE from 'three';
import type { Place } from '../data/places';
import type { Collider } from '../world/colliders';

export interface SpawnPoint {
  /** World-space position and heading (radians, 0 = north, clockwise). */
  x: number;
  z: number;
  heading: number;
}

export interface Region {
  x: number;
  z: number;
  radius: number;
}

/** A zone that fires once when the boat enters it (tutorial goals, discoveries). */
export interface Trigger {
  id: string;
  /** World-space centre and radius. */
  x: number;
  z: number;
  radius: number;
  /** Toast shown when it fires (HTML, trusted authoring content). */
  message?: string;
}

export interface IslandInstance {
  /** Root object, positioned in world space by the island itself. */
  readonly group: THREE.Object3D;
  /** World-space colliders for the boat (and later the player). */
  readonly colliders: readonly Collider[];
  /*
   * Water colour (shallows, reefs, foam line) needs no data here: terrain
   * meshes are on SEABED_LAYER and the SeabedMap reads them directly.
   */
  /** Calm-water zones where swell is damped (harbours, lagoons). */
  readonly sheltered: readonly Region[];
  /** Where a boat starts or returns to (harbour mouth). */
  readonly spawn?: SpawnPoint;
  /** One-shot zones (see Trigger). */
  readonly triggers?: readonly Trigger[];
  /** Per-frame animation hook (flags, people, smoke…). Optional. */
  update?(dt: number, time: number): void;
  dispose(): void;
}

export interface IslandBuildContext {
  place: Place;
  /** World origin of this place: `place.gamePos`. */
  originX: number;
  originZ: number;
  heightAt: (x: number, z: number) => number;
}

export type IslandBuilder = (ctx: IslandBuildContext) => IslandInstance | Promise<IslandInstance>;

/** Shape of every lazily imported island module (`src/islands/<id>.ts`). */
export interface IslandModule {
  build: IslandBuilder;
}
