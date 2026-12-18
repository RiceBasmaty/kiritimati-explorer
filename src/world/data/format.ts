/**
 * The shape of docs/world/world.json (version 2) and of the files the build
 * splits it into. See docs/world/MAP-SPEC.md for what every field means.
 *
 * World axes: x east, y south (three.js z = y), metres. Place geometry is
 * relative to the place origin (`x`, `y`).
 */

export type FlatRing = number[];
export type RawPolygon = FlatRing[];

export interface RawStop {
  name: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  r: number;
  movedM: number;
}

export interface RawPeak {
  x: number;
  y: number;
  realM: number;
  gameM: number;
  radius: number;
}

export interface RawCrossing {
  to: string;
  metres: number;
  seconds: number;
}

export type PlaceKind = 'continent' | 'high' | 'atoll' | 'ice';
export type TravelMode = 'foot' | 'moped' | 'car' | 'snow';

export interface RawPlace {
  id: string;
  name: string;
  country: string;
  kind: PlaceKind;
  x: number;
  y: number;
  realX: number;
  realY: number;
  lat0: number;
  lon0: number;
  scale: number;
  size: number;
  realAreaKm2: number;
  realSizeKm: number;
  ringAreaKm2?: number;
  bounds: [number, number, number, number];
  tex: [number, number, number, number];
  widen: number;
  mode: TravelMode;
  speed: number;
  parts: Array<{ stops: string[]; travel: number; stopSec: number; travelSec: number }>;
  stops: RawStop[];
  roads: FlatRing[];
  peaks: RawPeak[];
  lakes: RawPolygon[];
  land: RawPolygon[];
  lagoon?: FlatRing;
  crossings: RawCrossing[];
}

export interface RawTestRoute {
  id: string;
  name: string;
  mode: 'car' | 'boat' | 'foot' | 'moped';
  speed: number;
  path: Array<[number, number]>;
  metres: number;
  seconds: number;
}

export interface RawMeta {
  name: string;
  version: number;
  units: string;
  bounds: [number, number, number, number];
  rules: Record<string, unknown>;
  speedsMps: Record<string, number>;
  attribution: string;
}

export interface RawWorld {
  meta: RawMeta;
  drawnLine: Array<[number, number]>;
  testRoutes: RawTestRoute[];
  places: RawPlace[];
}

// ---------------------------------------------------------------------------
// Split files served to the game (public URL /world/…)

/** A road with its class: `main` roads lie on a test route; everything else is a dirt track. */
export interface Road {
  main: boolean;
  /** Flat polyline in place-local metres. */
  line: FlatRing;
}

/** Per place, in /world/index.json: enough to draw the chart and decide what to stream. */
export interface PlaceHeader {
  id: string;
  name: string;
  country: string;
  kind: PlaceKind;
  x: number;
  y: number;
  lat0: number;
  lon0: number;
  scale: number;
  size: number;
  bounds: [number, number, number, number];
  widen: number;
  mode: TravelMode;
  speed: number;
  stops: RawStop[];
  crossings: RawCrossing[];
  /** Simplified outer coast rings (local metres), for the chart and distant silhouettes. */
  outline: FlatRing[];
  /** Simplified lagoon ring, atolls only. */
  lagoon?: FlatRing;
  /** File with the full geometry, relative to the index. Content-hashed. */
  file: string;
}

export interface WorldIndex {
  version: number;
  /** SHA-256 prefix of the world.json the files were built from. */
  source: string;
  bounds: [number, number, number, number];
  speeds: Record<string, number>;
  attribution: string;
  places: PlaceHeader[];
  testRoutes: RawTestRoute[];
}

/** Full geometry of one place, in /world/<id>.<hash>.json. */
export interface PlaceFile {
  id: string;
  land: RawPolygon[];
  lakes: RawPolygon[];
  lagoon?: FlatRing;
  roads: Road[];
  peaks: RawPeak[];
  ringAreaKm2?: number;
  realAreaKm2: number;
  /** Real cliff coasts and the beaches inside them (world-overrides.json). */
  cliffs: Array<{ name: string; ring: FlatRing; height: number; strength: number }>;
  beaches: Array<{ name: string; x: number; y: number; r: number }>;
  /** Rivers traced at build time from each lake's outlet down its valley to the sea. */
  rivers?: River[];
}

/** A river: centre line (place-local), water level at each vertex (falls to the sea), width. */
export interface River {
  lake: number;
  line: FlatRing;
  level: number[];
  width: number;
}
