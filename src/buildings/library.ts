/**
 * Building library: per-region archetypes (docs/AUDIT-AND-PLAN.md §3.3).
 *
 * The OSM footprint says *where* and *how big*; the archetype says *what it
 * looks like*. Each region has its own library (`au`, later `fj`, `tv`, …);
 * the classifier (tools/geo, then `pickArchetype` at runtime) maps a
 * footprint to an archetype id. Archetypes draw on a rectangular lot (the
 * footprint's oriented bounding box when it is close to rectangular) and
 * must stay cheap: simple masses, flat colours, no textures.
 */
import type { Mesher } from './kit';

export interface BuildArgs {
  /** Lot width along the street (x) and depth (z), metres. */
  w: number;
  d: number;
  storeys: number;
  rng: () => number;
}

export interface Archetype {
  id: string;
  /** Display name for the gallery. */
  name: string;
  /** Era or period, for the gallery and the reference board. */
  era: string;
  /** What it is and where it is typical (real places), one or two sentences. */
  description: string;
  /** Typical storey range. */
  storeys: readonly [number, number];
  /** Which lot side is the street front: the short or the long side of a footprint. */
  front: 'short' | 'long';
  /** Gallery samples (a few variants). */
  samples: ReadonlyArray<{ w: number; d: number; storeys: number; seed: number }>;
  /** Draw the building on the lot. Returns its overall height (metres). */
  build(m: Mesher, a: BuildArgs): number;
}

export interface Library {
  region: string;
  name: string;
  archetypes: readonly Archetype[];
}

const libraries = new Map<string, Library>();

export function registerLibrary(lib: Library): Library {
  libraries.set(lib.region, lib);
  return lib;
}

export function getLibrary(region: string): Library | undefined {
  return libraries.get(region);
}
