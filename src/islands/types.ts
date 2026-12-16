/**
 * Contract between the world and an island module.
 *
 * An island module builds its scene around the local origin; the loader places
 * it at the place's world position (`place.pos`, game metres). Everything an island needs comes from
 * `places.json` plus its own module, so adding a place never touches engine code.
 */
import type * as THREE from 'three';
import type { Place } from '../data/places';
import type { Collider } from '../world/colliders';
import type { TileStreamer } from './real';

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
  /** Tile streamer of a baked place (stats, change tracking). */
  readonly streamer?: TileStreamer;
  /** The visitor jetty (world metres): shore end, unit direction out to sea, length and deck height. */
  readonly jetty?: Jetty;
  /** Terrain height at a world position, if the place has height data there (else undefined). */
  groundAt?(x: number, z: number): number | undefined;
  /** Obstacles for ground vehicles near a world position (building footprints, landmarks), appended to `out`. */
  obstaclesNear?(x: number, z: number, r: number, out: Collider[]): Collider[];
  /** True on a road (world x/z). */
  onRoad?(x: number, z: number): boolean;
  /** Direction of the road at a world position (radians, 0 = north, clockwise), or null off the road. */
  roadDirection?(x: number, z: number): number | null;
  /** Per-frame hook: streaming around the player (world x/z) and animation. Optional. */
  update?(dt: number, time: number, focusX?: number, focusZ?: number): void;
  dispose(): void;
}

export interface IslandBuildContext {
  place: Place;
  /** World origin of this place: `place.pos` (game metres). */
  originX: number;
  originZ: number;
  heightAt: (x: number, z: number) => number;
}

export type IslandBuilder = (ctx: IslandBuildContext) => IslandInstance | Promise<IslandInstance>;

/** Shape of every lazily imported island module (`src/islands/<id>.ts`). */
export interface IslandModule {
  build: IslandBuilder;
}

export interface Jetty {
  x: number;
  z: number;
  dx: number;
  dz: number;
  len: number;
  deckY: number;
}
