/**
 * Splits world.json into the index (chart and streaming decisions) and one
 * file per place (full geometry), so the game downloads only what it needs.
 * Pure: the Vite plugin calls it at build time and writes the files.
 *
 * Imports carry `.ts` extensions because vite.config.ts loads this file natively.
 */
import { lineDist, simplifyRing } from '../geom.ts';
import { traceRivers } from '../terrain/PlaceTerrain.ts';
import { coastFeatures, EMPTY_OVERRIDES, type WorldOverrides } from './overrides.ts';
import type { FlatRing, PlaceFile, PlaceHeader, RawPlace, RawWorld, Road, WorldIndex } from './format.ts';

/**
 * Outline tolerance for the index (metres). The index is part of the first
 * load, so it stays coarse; close up, the chart draws the place file instead.
 */
export const OUTLINE_TOLERANCE_M = 8;
const round = (r: number[]): number[] => r.map((v) => Math.round(v));
/** A road is a main road when this share of its points lies within MAIN_ROAD_NEAR_M of a test route. */
const MAIN_ROAD_SHARE = 0.6;
const MAIN_ROAD_NEAR_M = 6;

/** Test-route paths that run on land, in place-local coordinates (boat routes excluded). */
function localRoutes(w: RawWorld, p: RawPlace): FlatRing[] {
  return w.testRoutes.filter((t) => t.mode !== 'boat').map((t) => t.path.flatMap(([x, y]) => [x - p.x, y - p.y]));
}

/** Main roads lie on a test route (MAP-SPEC: "Treat them as dirt tracks, except those on a testRoutes path"). */
export function classifyRoads(w: RawWorld, p: RawPlace): Road[] {
  const routes = localRoutes(w, p);
  return p.roads.map((line) => {
    let near = 0;
    const n = line.length / 2;
    for (let i = 0; i < line.length; i += 2) if (routes.some((r) => lineDist(line[i]!, line[i + 1]!, r) <= MAIN_ROAD_NEAR_M)) near++;
    return { main: n > 0 && near / n >= MAIN_ROAD_SHARE, line };
  });
}

export interface SplitResult {
  index: Omit<WorldIndex, 'places'> & { places: Array<Omit<PlaceHeader, 'file'>> };
  files: Map<string, PlaceFile>;
}

export function splitWorld(w: RawWorld, source: string, overrides: WorldOverrides = EMPTY_OVERRIDES): SplitResult {
  const files = new Map<string, PlaceFile>();
  const places = w.places.map((p) => {
    const file: PlaceFile = {
      id: p.id,
      land: p.land,
      lakes: p.lakes,
      roads: classifyRoads(w, p),
      peaks: p.peaks,
      realAreaKm2: p.realAreaKm2,
      ...coastFeatures(overrides, p.id),
      ...(p.lagoon ? { lagoon: p.lagoon } : {}),
      ...(p.ringAreaKm2 !== undefined ? { ringAreaKm2: p.ringAreaKm2 } : {}),
    };
    const header: Omit<PlaceHeader, 'file'> = {
      id: p.id,
      name: p.name,
      country: p.country,
      kind: p.kind,
      x: p.x,
      y: p.y,
      lat0: p.lat0,
      lon0: p.lon0,
      scale: p.scale,
      size: p.size,
      bounds: p.bounds,
      widen: p.widen,
      mode: p.mode,
      speed: p.speed,
      stops: p.stops,
      crossings: p.crossings,
      outline: p.land.map((poly) => round(simplifyRing(poly[0]!, OUTLINE_TOLERANCE_M))),
      ...(p.lagoon ? { lagoon: round(simplifyRing(p.lagoon, OUTLINE_TOLERANCE_M)) } : {}),
    };
    // Rivers depend on the terrain, which needs the header: traced last.
    const rivers = traceRivers({ ...header, file: '' }, file);
    if (rivers.length) file.rivers = rivers;
    files.set(p.id, file);
    return header;
  });
  return {
    index: {
      version: w.meta.version,
      source,
      bounds: w.meta.bounds,
      speeds: w.meta.speedsMps,
      attribution: w.meta.attribution,
      places,
      testRoutes: w.testRoutes,
    },
    files,
  };
}
