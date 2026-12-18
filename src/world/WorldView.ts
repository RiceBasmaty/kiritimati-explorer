/**
 * What the game needs to know about the land: ground height, obstacles,
 * colliders and what is loaded. `Game` talks only to this interface, so the
 * streaming world (built from world.json) can replace the empty ocean below
 * without touching movement, camera or HUD code.
 */
import type { Collider } from './colliders';

/** Calm water near land: the swell is damped inside the radius (world metres). */
export interface ShelteredRegion {
  x: number;
  z: number;
  radius: number;
}

export interface WaterHere {
  /** Water surface height (m); the sea is at 0 (the waves move about it). */
  level: number;
  kind: 'sea' | 'lake' | 'river';
}

export interface WhereIs {
  place: string;
  stop: string;
  /** Metres to the stop. */
  stopDistance: number;
  /** On the place's land (or its lakes), rather than off its coast. */
  ashore: boolean;
}

export interface WorldView {
  /** Ground height in metres at a world point, or undefined where nothing is loaded (open sea). */
  groundAt(x: number, z: number): number | undefined;
  /** Open water over a world point (sea, lake or river surface above the ground), or undefined on dry land. */
  waterAt(x: number, z: number): WaterHere | undefined;
  /** The place a point is in or off, and its nearest stop (for the HUD), or null far out at sea. */
  whereIs(x: number, z: number): WhereIs | null;
  /** Ground surface class at a world point (terrain/PlaceTerrain `Surface`), undefined where nothing is loaded. */
  surfaceAt(x: number, z: number): number | undefined;
  /** Is the point on a main road (smoother, faster)? */
  onRoad(x: number, z: number): boolean;
  /** Heading of the nearest road at the point (radians, 0 = north), or null when off-road. */
  roadDirection(x: number, z: number): number | null;
  /** Solid things around a point: buildings, rocks, dense trees. */
  obstaclesNear(x: number, z: number, r: number): readonly Collider[];
  /** Coastline colliders of the loaded places, for the boat. */
  readonly colliders: readonly Collider[];
  readonly sheltered: readonly ShelteredRegion[];
  /** Centres of loaded places (birds circle them). */
  loadedCentres(): ReadonlyArray<{ x: number; z: number }>;
  loadedIds(): string[];
  /** Stream around the player. Called once per frame. */
  update(dt: number, time: number, x: number, z: number): void;
  /** Resolves when everything requested so far has loaded. */
  settled(): Promise<void>;
  dispose(): void;
}

/** Open ocean everywhere: the world before any place is loaded. */
export class EmptyWorld implements WorldView {
  readonly colliders: readonly Collider[] = [];
  readonly sheltered: readonly ShelteredRegion[] = [];
  groundAt(): number | undefined {
    return undefined;
  }
  waterAt(): WaterHere | undefined {
    return { level: 0, kind: 'sea' };
  }
  whereIs(): WhereIs | null {
    return null;
  }
  surfaceAt(): number | undefined {
    return undefined;
  }
  onRoad(): boolean {
    return false;
  }
  roadDirection(): number | null {
    return null;
  }
  obstaclesNear(): readonly Collider[] {
    return [];
  }
  loadedCentres(): ReadonlyArray<{ x: number; z: number }> {
    return [];
  }
  loadedIds(): string[] {
    return [];
  }
  update(): void {}
  settled(): Promise<void> {
    return Promise.resolve();
  }
  dispose(): void {}
}
