/**
 * Data fixes to world.json v2, kept apart in docs/world/world-overrides.json
 * so the map file stays as delivered. The map-and-design chat folds them into
 * map version 3. Every entry carries a reason. Coordinates are place-local game
 * metres (x east, y south), as in world.json; lat/lon are given for checking.
 *
 * Imports carry `.ts` extensions because vite.config.ts loads this file natively.
 */
import type { FlatRing, RawWorld } from './format.ts';

export interface StopOverride {
  place: string;
  name: string;
  x: number;
  y: number;
  lat: number;
  lon: number;
  reason: string;
}

export interface PeakOverride {
  place: string;
  /** Peak to move, found by its old centre (within 2 m). */
  from: { x: number; y: number };
  to: { x: number; y: number };
  reason: string;
}

export interface RoadOverride {
  place: string;
  /** Index into the place's `roads` in world.json v2. */
  index: number;
  line: FlatRing;
  reason: string;
}

export interface RouteOverride {
  id: string;
  /** World game metres, like testRoutes in world.json. */
  path: Array<[number, number]>;
  metres: number;
  seconds: number;
  reason: string;
}

/** A stretch of real cliff coast: coast points inside `ring` become cliffs. */
export interface CliffCoast {
  place: string;
  name: string;
  ring: FlatRing;
  /** Cliff top height in game metres (real height ^ 0.62). */
  height: number;
  /** 1 = cliff everywhere along it; lower mixes cliffs with coves. */
  strength: number;
  reason: string;
}

/** A beach or landing inside a cliff coast (a circle, place-local). */
export interface CoastBeach {
  place: string;
  name: string;
  x: number;
  y: number;
  r: number;
  reason: string;
}

export interface AcceptedException {
  place: string;
  rule: 'size';
  reason: string;
}

export interface WorldOverrides {
  version: number;
  appliesTo: string;
  stops: StopOverride[];
  peaks: PeakOverride[];
  roads: RoadOverride[];
  routes: RouteOverride[];
  coastCliffs: CliffCoast[];
  coastBeaches: CoastBeach[];
  exceptions: AcceptedException[];
}

/** Return a copy of the world with the overrides applied. Throws if an entry no longer matches. */
export function applyOverrides(w: RawWorld, o: WorldOverrides): RawWorld {
  const out: RawWorld = structuredClone(w);
  const place = (id: string): RawWorld['places'][number] => {
    const p = out.places.find((q) => q.id === id);
    if (!p) throw new Error(`world-overrides: no place "${id}"`);
    return p;
  };
  for (const s of o.stops) {
    const stop = place(s.place).stops.find((q) => q.name === s.name);
    if (!stop) throw new Error(`world-overrides: no stop "${s.name}" in ${s.place}`);
    Object.assign(stop, { x: s.x, y: s.y, lat: s.lat, lon: s.lon });
  }
  for (const k of o.peaks) {
    const peak = place(k.place).peaks.find((q) => Math.hypot(q.x - k.from.x, q.y - k.from.y) < 2);
    if (!peak) throw new Error(`world-overrides: no peak at ${k.from.x},${k.from.y} in ${k.place}`);
    peak.x = k.to.x;
    peak.y = k.to.y;
  }
  for (const r of o.roads) {
    const p = place(r.place);
    if (!p.roads[r.index]) throw new Error(`world-overrides: no road ${r.index} in ${r.place}`);
    p.roads[r.index] = r.line;
  }
  for (const r of o.routes) {
    const t = out.testRoutes.find((q) => q.id === r.id);
    if (!t) throw new Error(`world-overrides: no test route "${r.id}"`);
    Object.assign(t, { path: r.path, metres: r.metres, seconds: r.seconds });
  }
  return out;
}

/** Cliff coasts and beaches for one place, for the place file. */
export function coastFeatures(o: WorldOverrides, id: string): { cliffs: CliffCoast[]; beaches: CoastBeach[] } {
  return { cliffs: o.coastCliffs.filter((c) => c.place === id), beaches: o.coastBeaches.filter((b) => b.place === id) };
}

export const EMPTY_OVERRIDES: WorldOverrides = { version: 1, appliesTo: '', stops: [], peaks: [], roads: [], routes: [], coastCliffs: [], coastBeaches: [], exceptions: [] };
