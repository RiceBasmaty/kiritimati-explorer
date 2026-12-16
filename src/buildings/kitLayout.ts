/**
 * OSM footprints → building-kit layout lines, at real size.
 *
 * The kit (src/vendor/sydney) builds a building from stacked modules that
 * are about 1 unit = 7–9 m. For every baked footprint we:
 *   1. fit the minimum-area rectangle (centre, long axis, length, width);
 *   2. pick a kit type from the baked style, size and height;
 *   3. fill the rectangle with one or more modules, each scaled to real
 *      metres, with a floor count and a vertical stretch that hit the real
 *      height.
 * Output positions are in the same island-local metres as the footprints.
 * Pure and deterministic (seeded by position), so it is unit-tested.
 */
import type { KitBuilding } from '../vendor/sydney/sydney-kit';
import type { BuildingRecord } from '../world/placeData';

/** Baked style ids (tools/geo/build.py, src/islands/buildings.ts). */
const STYLE = { GLASS_TOWER: 0, SANDSTONE: 1, RES_BLOCK: 2, TERRACE: 3, WAREHOUSE: 4 } as const;
const ROOF_FLAT = 0;

interface Module {
  /** Footprint of one module in kit units: width along the front (x) and depth (z). */
  w: number;
  d: number;
  /** Stack heights in kit units: ground piece, each further floor piece, top. */
  ground: number;
  floor: number;
  top: number;
  /** Storeys one floor piece stands for. */
  storeysPerFloor: number;
  floors: [number, number];
  /** Metres per kit unit at which one storey is about 3.3 m. */
  S: number;
  /** How far the module may be scaled to fit a footprint (× S). */
  fit: [number, number];
  tops?: string[];
  adds?: string[];
  bays?: [number, number];
}

/** Measured from Sydney_City_Kit.glb (part bounding boxes and heights). */
export const MODULES: Record<string, Module> = {
  terrace: { w: 0.62, d: 1.45, ground: 0.47, floor: 0.47, top: 0.35, storeysPerFloor: 1, floors: [2, 3], S: 7.2, fit: [0.8, 1.35], tops: ['parapet', 'gable'] },
  bungalow: { w: 1.72, d: 1.9, ground: 0.42, floor: 0, top: 0.6, storeysPerFloor: 1, floors: [1, 1], S: 7.5, fit: [0.75, 1.35], tops: ['gable', 'hip'] },
  flats: { w: 2.04, d: 1.8, ground: 0.5, floor: 0.44, top: 0.5, storeysPerFloor: 1, floors: [2, 6], S: 7.5, fit: [0.8, 1.3], tops: ['hip', 'deco'], adds: ['balcony'] },
  deco: { w: 2.3, d: 2.0, ground: 0.54, floor: 0.44, top: 0.3, storeysPerFloor: 1, floors: [2, 8], S: 7.5, fit: [0.8, 1.3], tops: ['fin', 'flat'], adds: ['balcony'] },
  block: { w: 2.0, d: 2.2, ground: 0.6, floor: 0.5, top: 0.35, storeysPerFloor: 1, floors: [1, 8], S: 6.8, fit: [0.8, 1.35], tops: ['cornice', 'flat'] },
  civic: { w: 3.55, d: 2.6, ground: 0.78, floor: 0.74, top: 0.5, storeysPerFloor: 1, floors: [2, 4], S: 6.0, fit: [0.8, 1.4] },
  pub: { w: 1.85, d: 1.85, ground: 0.58, floor: 0.52, top: 0.42, storeysPerFloor: 1, floors: [2, 3], S: 6.5, fit: [0.85, 1.3] },
  warehouse: { w: 1.02, d: 2.3, ground: 0.62, floor: 0.52, top: 0.62, storeysPerFloor: 1, floors: [1, 4], S: 7.5, fit: [0.8, 1.35], bays: [1, 8] },
  tower: { w: 2.3, d: 2.3, ground: 0.95, floor: 1.2, top: 0.8, storeysPerFloor: 3, floors: [3, 10], S: 9, fit: [0.8, 2.4], tops: ['crown', 'flat'] },
  slab: { w: 2.66, d: 1.5, ground: 0.56, floor: 0.37, top: 0.6, storeysPerFloor: 1, floors: [4, 14], S: 9, fit: [0.8, 1.8] },
  round: { w: 2.6, d: 2.6, ground: 1.0, floor: 1.2, top: 0.7, storeysPerFloor: 3, floors: [3, 11], S: 9, fit: [0.8, 2.2] },
};

/** Palette names per type (sydney-kit.js PALETTES). */
const PALETTE_NAMES: Record<string, string[]> = {
  terrace: ['lemon', 'sky', 'coral', 'white', 'mint', 'lilac', 'ochre', 'teal'],
  bungalow: ['brick', 'cream', 'sage', 'sky', 'plum'],
  flats: ['brick', 'plum', 'cream', 'aqua'],
  deco: ['aqua', 'cream', 'coral', 'blue'],
  block: ['rose', 'cream', 'ochre', 'teal', 'coral'],
  civic: ['sandstone', 'honey', 'pale'],
  pub: ['green', 'ochre', 'rose', 'blue'],
  warehouse: ['sandstone', 'brick', 'pale'],
  tower: ['harbour', 'teal', 'bronze', 'pearl'],
  slab: ['aqua', 'coral', 'pearl'],
  round: ['pearl', 'bronze', 'blue'],
};

export interface Rect {
  cx: number;
  cz: number;
  /** Unit vector of the long axis. */
  ux: number;
  uz: number;
  /** Long and short side, metres. */
  length: number;
  width: number;
}

/** Minimum-area enclosing rectangle (edge-aligned search over the convex outline). */
export function fitRect(points: ReadonlyArray<readonly [number, number]>): Rect {
  let best: Rect | null = null;
  let bestArea = Infinity;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[(i + 1) % n]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of points) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea - 1e-9) {
      bestArea = area;
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const cx = cu * ux - cv * uz, cz = cu * uz + cv * ux;
      const a = u1 - u0, b = v1 - v0;
      best = a >= b ? { cx, cz, ux, uz, length: a, width: b } : { cx, cz, ux: -uz, uz: ux, length: b, width: a };
    }
  }
  return best ?? { cx: points[0]?.[0] ?? 0, cz: points[0]?.[1] ?? 0, ux: 1, uz: 0, length: 1, width: 1 };
}

/** Small deterministic hash of a position → [0, 1). */
function hash(x: number, z: number, k: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

export interface KitLayoutOptions {
  /** Ground height (metres) at an island-local position. */
  height: (x: number, z: number) => number;
  /** Footprints whose centre lies in one of these circles are skipped (hand-placed landmarks). */
  exclude?: ReadonlyArray<{ x: number; z: number; r: number }>;
}

/** Pick the kit type for a footprint. */
export function chooseType(rec: BuildingRecord, r: Rect, pick: number): string {
  const h = rec.height;
  const area = r.length * r.width;
  switch (rec.style) {
    case STYLE.GLASS_TOWER:
      if (h >= 60) return r.length / r.width < 1.35 && pick < 0.3 ? 'round' : 'tower';
      return r.length / r.width > 1.7 ? 'slab' : h > 30 ? 'tower' : 'block';
    case STYLE.SANDSTONE:
      if (h > 28) return 'block';
      return area > 280 ? 'civic' : pick < 0.08 ? 'pub' : 'block';
    case STYLE.WAREHOUSE:
      return 'warehouse';
    case STYLE.RES_BLOCK:
      if (h >= 30) return r.length / r.width > 1.6 ? 'slab' : 'tower';
      if (h >= 14) return r.length / r.width > 1.8 ? 'slab' : pick < 0.5 ? 'deco' : 'block';
      return pick < 0.55 ? 'flats' : pick < 0.8 ? 'deco' : 'block';
    default: // TERRACE: houses
      if (h <= 6.5 && area >= 60) return 'bungalow';
      if (h > 13 || (area > 450 && r.width > 16)) return pick < 0.6 ? 'flats' : 'block';
      return 'terrace';
  }
}

const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** Metres a module is sunk below the lowest ground under it. */
const SINK = 0.4;

/** Stack height (kit units) for `pieces` floor pieces of a module, ground included. */
function stackHeight(m: Module, pieces: number): number {
  return m.ground + Math.max(0, pieces - 1) * m.floor + m.top;
}

/** Layout lines for one footprint. */
export function layoutBuilding(rec: BuildingRecord, opts: KitLayoutOptions): KitBuilding[] {
  if (rec.points.length < 3) return [];
  const r = fitRect(rec.points);
  if (r.length * r.width < 24) return []; // sheds, kiosks
  if (opts.exclude?.some((e) => Math.hypot(r.cx - e.x, r.cz - e.z) < e.r)) return [];
  const pick = hash(r.cx, r.cz, 1);
  const type = chooseType(rec, r, pick);
  const m = MODULES[type]!;

  // Front along the long axis (rows, slabs, warehouses), facing one side of it at random.
  const flip = hash(r.cx, r.cz, 2) < 0.5 ? 1 : -1;
  // Single terrace houses face their short end (the street); everything else its long side.
  const narrowHouse = type === 'terrace' && r.width < m.w * m.S * 1.6;
  const wAxis = narrowHouse ? { x: -r.uz, z: r.ux } : { x: r.ux, z: r.uz };
  const along = narrowHouse ? r.width : r.length;
  const deep = narrowHouse ? r.length : r.width;
  // Facing direction = perpendicular to the width axis.
  const fx = -wAxis.z * flip, fz = wAxis.x * flip;
  const turn = (Math.atan2(fx, fz) * 180) / Math.PI;

  // Modules across the width and depth, each scaled to fill its share.
  const single = type === 'tower' || type === 'round' || type === 'bungalow' || type === 'civic' || type === 'pub';
  const bayed = !!m.bays;
  let nx = single ? 1 : Math.max(1, Math.round(along / (m.w * m.S * (bayed ? m.bays![1] : 1))));
  let nz = single || type === 'terrace' ? 1 : Math.max(1, Math.round(deep / (m.d * m.S)));
  nx = Math.min(nx, 8);
  nz = Math.min(nz, 4);
  const cellW = along / nx, cellD = deep / nz;
  let bays = 1;
  let s: number;
  if (bayed) {
    bays = Math.min(m.bays![1], Math.max(m.bays![0], Math.round(cellW / (m.w * m.S))));
    s = Math.min(cellW / (bays * m.w), cellD / m.d);
  } else if (type === 'terrace' && !narrowHouse) {
    // A row: as many houses as fit along the frontage.
    nx = Math.min(24, Math.max(1, Math.round(along / (m.w * m.S))));
    s = Math.min(along / (nx * m.w), deep / m.d);
  } else {
    s = Math.min((type === 'terrace' ? along : cellW) / m.w, cellD / m.d);
  }
  s = Math.min(m.S * m.fit[1], Math.max(m.S * m.fit[0], s));
  const stepW = along / nx;

  // Floors and stretch to reach the real height.
  const want = Math.max(3, rec.height) / s; // kit units
  let pieces = m.floors[0];
  let bestErr = Infinity;
  for (let f = m.floors[0]; f <= m.floors[1]; f++) {
    const err = Math.abs(stackHeight(m, f) - want);
    if (err < bestErr) {
      bestErr = err;
      pieces = f;
    }
  }
  const tall = type === 'tower' || type === 'round' || type === 'slab';
  const stretch = Math.min(tall ? 2.2 : 1.3, Math.max(0.75, want / stackHeight(m, pieces)));

  const tops = m.tops;
  let top = tops ? tops[Math.floor(hash(r.cx, r.cz, 3) * tops.length)] : undefined;
  if (type === 'terrace') top = rec.roof === ROOF_FLAT ? 'parapet' : 'gable';
  if (type === 'bungalow') top = rec.roof === 2 ? 'hip' : 'gable';
  const names = PALETTE_NAMES[type]!;
  const out: KitBuilding[] = [];
  const dAxis = { x: fx, z: fz };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const ou = -along / 2 + stepW * (i + 0.5);
      const ov = -deep / 2 + cellD * (j + 0.5);
      const x = r.cx + wAxis.x * ou + dAxis.x * ov;
      const z = r.cz + wAxis.z * ou + dAxis.z * ov;
      const k = hash(x, z, 4);
      // Rows of terraces vary their colours house by house; larger buildings keep one palette.
      const palette = names[Math.floor((type === 'terrace' ? k : pick) * names.length)]!;
      // Stand on the lowest ground under the module (centre and four corners), sunk a little so
      // no gap shows on a slope; the uphill side then reads as a plinth, not as ground poking through.
      const hu = stepW / 2;
      const hv = cellD / 2;
      let y = opts.height(x, z);
      for (const [su, sv] of CORNERS) {
        y = Math.min(y, opts.height(x + wAxis.x * hu * su + dAxis.x * hv * sv, z + wAxis.z * hu * su + dAxis.z * hv * sv));
      }
      y -= SINK;
      const b: KitBuilding = { type, at: [x, y, z], turn, palette, scale: s, stretch, seed: Math.floor(k * 997) };
      if (m.floors[1] > 1) b.floors = pieces;
      if (top) b.top = top;
      if (bayed) b.bays = bays;
      if (m.adds && hash(x, z, 5) < 0.35) b.add = [m.adds[0]!];
      out.push(b);
    }
  }
  return out;
}


/** Layout lines for many footprints. */
export function layoutCity(recs: readonly BuildingRecord[], opts: KitLayoutOptions): KitBuilding[] {
  const out: KitBuilding[] = [];
  for (const r of recs) for (const b of layoutBuilding(r, opts)) out.push(b);
  return out;
}

/** Metres per storey the layout aims for, for tests and the gallery. */
export function storeyMetres(type: string): number {
  const m = MODULES[type]!;
  return (m.floor || m.ground) * m.S / m.storeysPerFloor;
}
