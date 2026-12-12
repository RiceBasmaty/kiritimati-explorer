/**
 * Shared world-data constants (land classes, flora) and the chart index
 * (`public/world/chart.json`, world-space coastlines written by tools/geo/build.py).
 * Place data itself (tile pyramid) is read by placeData.ts.
 */

/** Land classes; keep in sync with tools/geo/build.py. */
export const LandClass = {
  SEA: 0,
  SAND: 1,
  GRASS: 2,
  FOREST: 3,
  URBAN: 4,
  ROCK: 5,
  SCRUB: 6,
  PARK: 7,
  LAKE: 8,
  REEF: 9,
  LAGOON: 10,
  PASS: 11,
} as const;

export type Flora = 'temperate' | 'tropical' | 'atoll' | 'norfolk';

/** Chart index: simplified world-space coastlines of every place (one small file, loaded at boot). */
export interface ChartPlace {
  /** World-space rings (game metres), each flattened as [x0, z0, x1, z1, …]. */
  coast: number[][];
  reef: number[][];
  radius: number;
}

export interface ChartData {
  format: number;
  places: Record<string, ChartPlace>;
}

let chartPromise: Promise<ChartData> | null = null;

export function loadChart(): Promise<ChartData> {
  chartPromise ??= fetch(`${import.meta.env.BASE_URL}world/chart.json`).then((r) => {
    if (!r.ok) throw new Error(`chart.json: HTTP ${r.status}`);
    return r.json() as Promise<ChartData>;
  });
  return chartPromise;
}
