/**
 * Terrain colours per landscape type, as data (palettes/<type>.json). A place uses the
 * palette that lists it by id, else the first whose `kinds` include its kind.
 */
import alpine from './alpine.json';
import atoll from './atoll.json';
import pineCliff from './pine-cliff.json';

export interface TerrainPalette {
  name: string;
  places: string[];
  kinds: string[];
  lushGrass: string;
  dryGrass: string;
  tussock: string;
  dirt: string;
  gravel: string;
  rock: string;
  scree: string;
  sand: string;
  wetSand: string;
  mud: string;
  snow: string;
  road: string;
  track: string;
  /** 0..1: how much of the grass is dry overall. */
  dryness: number;
  /** Tussock takes over grass between these heights (game metres). */
  tussockFrom: number;
  tussockTo: number;
}

export const PALETTES: readonly TerrainPalette[] = [alpine, pineCliff, atoll];

export function paletteFor(place: { id: string; kind: string }): TerrainPalette {
  return PALETTES.find((p) => p.places.includes(place.id)) ?? PALETTES.find((p) => p.kinds.includes(place.kind)) ?? PALETTES[0]!;
}

/** The colour keys a palette carries, in a fixed order (shader uniforms). */
export const COLOUR_KEYS = ['lushGrass', 'dryGrass', 'tussock', 'dirt', 'gravel', 'rock', 'scree', 'sand', 'wetSand', 'mud', 'snow', 'road', 'track'] as const;
