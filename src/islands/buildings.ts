/**
 * City buildings from baked OSM footprints (see tools/geo/build.py).
 *
 * "Full" buildings (inside the walkable zone) get a facade style with window
 * bands and a flat, gabled or hipped roof. "Massing" buildings (the rest of
 * the shoreline) are plain extruded blocks that fade into the fog.
 *
 * With thousands of footprints, the Batch/paint path is too slow, so faces
 * are written straight into per-chunk arrays (position, normal, colour, sway)
 * in the same layout `paint` produces, and drawn with the shared material.
 */
import * as THREE from 'three';
import { stylisedMaterial } from '../style/materials';
import { shade } from '../style/palette';
import { mid, SCALE } from '../core/scale';
import type { BuildingRecord } from '../world/placeData';

const STOREY = mid(SCALE.storey);

export const BuildingStyle = { GLASS_TOWER: 0, SANDSTONE: 1, RES_BLOCK: 2, TERRACE: 3, WAREHOUSE: 4 } as const;
export const RoofShape = { FLAT: 0, GABLED: 1, HIPPED: 2 } as const;

interface Facade {
  walls: THREE.Color[];
  band: THREE.Color;
  roofs: THREE.Color[];
  /** Window band spacing and window share of each band (0 = no bands). */
  bandH: number;
  window: number;
}

const FACADES: Record<number, Facade> = {
  [BuildingStyle.GLASS_TOWER]: {
    walls: [shade('glass', 0.95, 'whitewash', 0.25), shade('glass', 0.82, 'skyTop', 0.2), shade('rock', 1.0, 'glass', 0.45), shade('whitewash', 0.9, 'glass', 0.35)],
    band: shade('glass', 0.62, 'ink', 0.25),
    roofs: [shade('rock', 0.9), shade('whitewash', 0.8)],
    bandH: STOREY * 1.0,
    window: 0.55,
  },
  [BuildingStyle.SANDSTONE]: {
    walls: [shade('sand', 0.92, 'timber', 0.18), shade('sand', 0.98, 'roofRed', 0.08), shade('sand', 0.86, 'rock', 0.2)],
    band: shade('sand', 0.62, 'ink', 0.15),
    roofs: [shade('rock', 0.75, 'glass', 0.15), shade('roofRed', 0.7, 'rock', 0.4)],
    bandH: STOREY * 1.15,
    window: 0.35,
  },
  [BuildingStyle.RES_BLOCK]: {
    walls: [shade('whitewash', 0.96), shade('sand', 1.0, 'whitewash', 0.5), shade('whitewash', 0.9, 'rock', 0.2), shade('sand', 0.94, 'roofRed', 0.12)],
    band: shade('glass', 0.7, 'ink', 0.2),
    roofs: [shade('rock', 0.85), shade('roofRed', 0.82)],
    bandH: STOREY,
    window: 0.4,
  },
  [BuildingStyle.TERRACE]: {
    walls: [shade('sand', 0.95, 'roofRed', 0.15), shade('whitewash', 0.94), shade('roofRed', 0.85, 'sand', 0.45), shade('sand', 0.9, 'foliageLight', 0.1)],
    band: shade('timber', 0.7, 'ink', 0.1),
    roofs: [shade('roofRed', 0.85), shade('rock', 0.7, 'ink', 0.15), shade('roofRed', 0.72, 'timber', 0.3)],
    bandH: 0,
    window: 0,
  },
  [BuildingStyle.WAREHOUSE]: {
    walls: [shade('timber', 0.85, 'sand', 0.45), shade('rock', 0.92, 'sand', 0.2), shade('roofRed', 0.7, 'timber', 0.4)],
    band: shade('timber', 0.55, 'ink', 0.2),
    roofs: [shade('rock', 0.85, 'glass', 0.1), shade('rock', 0.7)],
    bandH: 0,
    window: 0,
  },
};

const MASSING_WALLS = [shade('whitewash', 0.88, 'rock', 0.25), shade('sand', 0.9, 'rock', 0.2), shade('glass', 0.85, 'whitewash', 0.35), shade('whitewash', 0.82, 'sand', 0.3)];

class Chunk {
  pos: number[] = [];
  col: number[] = [];

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, c: THREE.Color): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
  }

  /** Quad p0 → p1 → p2 → p3 (counter-clockwise seen from the front). */
  quad(p: readonly number[], c: THREE.Color): void {
    this.tri(p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!, p[6]!, p[7]!, p[8]!, c);
    this.tri(p[0]!, p[1]!, p[2]!, p[6]!, p[7]!, p[8]!, p[9]!, p[10]!, p[11]!, c);
  }

  build(name: string, castShadow: boolean): THREE.Mesh | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('sway', new THREE.BufferAttribute(new Float32Array((this.pos.length / 3) * 2), 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, stylisedMaterial);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    this.pos = [];
    this.col = [];
    return m;
  }
}

function hash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function signedArea(pts: ReadonlyArray<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i]!;
    const [x1, z1] = pts[(i + 1) % pts.length]!;
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

/**
 * Normalise a footprint ring: drop the closing duplicate and order it so that
 * walls face outward. In x/z with +z south, a ring that is counter-clockwise
 * seen from above has a negative shoelace area.
 */
function ring(points: Array<[number, number]>): Array<[number, number]> {
  const pts = points.slice();
  const f = pts[0]!, l = pts[pts.length - 1]!;
  if (pts.length > 1 && Math.abs(f[0] - l[0]) < 1e-4 && Math.abs(f[1] - l[1]) < 1e-4) pts.pop();
  if (signedArea(pts) > 0) pts.reverse();
  return pts;
}

/** Walls with optional window bands; ring is counter-clockwise from above. */
function walls(ch: Chunk, pts: Array<[number, number]>, y0: number, y1: number, wall: THREE.Color, f: Facade | null): void {
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i]!;
    const [bx, bz] = pts[(i + 1) % pts.length]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    // Window bands only on edges long enough to read; first band is the ground floor.
    if (f && f.bandH > 0 && len > 4 && y1 - y0 > f.bandH * 1.6) {
      let y = y0;
      const top = y1 - f.bandH * 0.35;
      ch.quad([ax, y, az, bx, y, bz, bx, y + f.bandH, bz, ax, y + f.bandH, az], wall);
      y += f.bandH;
      while (y + f.bandH <= top) {
        const wy = y + f.bandH * (1 - f.window);
        ch.quad([ax, y, az, bx, y, bz, bx, wy, bz, ax, wy, az], wall);
        ch.quad([ax, wy, az, bx, wy, bz, bx, y + f.bandH, bz, ax, y + f.bandH, az], f.band);
        y += f.bandH;
      }
      ch.quad([ax, y, az, bx, y, bz, bx, y1, bz, ax, y1, az], wall);
    } else {
      ch.quad([ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az], wall);
    }
  }
}

function flatRoof(ch: Chunk, pts: Array<[number, number]>, y: number, c: THREE.Color): void {
  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const [i, j, k] of tris) {
    const a = pts[i!]!, b = pts[j!]!, d = pts[k!]!;
    // Upward normal: (b − a) × (d − a) must have +y, i.e. counter-clockwise from above.
    const cross = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (cross > 0) ch.tri(a[0], y, a[1], d[0], y, d[1], b[0], y, b[1], c);
    else ch.tri(a[0], y, a[1], b[0], y, b[1], d[0], y, d[1], c);
  }
}

/**
 * Pitched roof over a (near-)rectangular footprint: gable or hip along the
 * long axis. Falls back to flat for anything that is not four-cornered.
 */
function pitchedRoof(ch: Chunk, pts: Array<[number, number]>, y: number, roof: number, c: THREE.Color, wall: THREE.Color): boolean {
  if (pts.length !== 4) return false;
  const [p0, p1, p2, p3] = pts as [[number, number], [number, number], [number, number], [number, number]];
  const l01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const l12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  // Rotate the corner order so that edge a→b is a long side.
  const [a, b, cc, d] = l01 >= l12 ? [p0, p1, p2, p3] : [p1, p2, p3, p0];
  const short = Math.min(l01, l12);
  const long = Math.max(l01, l12);
  const rise = Math.min(short * 0.4, 5);
  const mAD = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
  const mBC = [(b[0] + cc[0]) / 2, (b[1] + cc[1]) / 2];
  // Ridge ends, pulled in for a hip roof.
  const inset = roof === RoofShape.HIPPED ? Math.min(short * 0.5, long * 0.35) / long : 0;
  const r0 = [mAD[0]! + (mBC[0]! - mAD[0]!) * inset, mAD[1]! + (mBC[1]! - mAD[1]!) * inset];
  const r1 = [mBC[0]! + (mAD[0]! - mBC[0]!) * inset, mBC[1]! + (mAD[1]! - mBC[1]!) * inset];
  const ry = y + rise;
  const dark = c.clone().multiplyScalar(0.86);
  // Long slopes (ring is counter-clockwise from above: a → b → c → d).
  ch.quad([a[0], y, a[1], b[0], y, b[1], r1[0]!, ry, r1[1]!, r0[0]!, ry, r0[1]!], c);
  ch.quad([cc[0], y, cc[1], d[0], y, d[1], r0[0]!, ry, r0[1]!, r1[0]!, ry, r1[1]!], dark);
  if (roof === RoofShape.HIPPED) {
    ch.tri(b[0], y, b[1], cc[0], y, cc[1], r1[0]!, ry, r1[1]!, c);
    ch.tri(d[0], y, d[1], a[0], y, a[1], r0[0]!, ry, r0[1]!, dark);
  } else {
    // Gable ends are wall-coloured triangles.
    ch.tri(b[0], y, b[1], cc[0], y, cc[1], r1[0]!, ry, r1[1]!, wall);
    ch.tri(d[0], y, d[1], a[0], y, a[1], r0[0]!, ry, r0[1]!, wall);
  }
  return true;
}

export interface CityOptions {
  /** Chunk size in metres (frustum culling granularity). */
  chunk?: number;
  /** Ground height (metres) at an x/z of the records' frame. */
  height: (x: number, z: number) => number;
  /** Skip buildings whose centre is inside one of these circles (island-local). */
  exclude?: Array<{ x: number; z: number; r: number }>;
}

/** Build baked buildings (one tile's, island-local metres) into chunked meshes. */
export function buildCity(records: readonly BuildingRecord[], opts: CityOptions): { group: THREE.Group; stats: { full: number; massing: number; triangles: number } } {
  const size = opts.chunk ?? 512;
  const full = new Map<string, Chunk>();
  const mass = new Map<string, Chunk>();
  const get = (m: Map<string, Chunk>, x: number, z: number): Chunk => {
    const k = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    let c = m.get(k);
    if (!c) m.set(k, (c = new Chunk()));
    return c;
  };
  const stats = { full: 0, massing: 0, triangles: 0 };
  for (const rec of records) addBuilding(rec);

  function addBuilding(rec: BuildingRecord): void {
    if (rec.points.length < 3 || rec.height <= 0) return;
    const pts = ring(rec.points);
    if (pts.length < 3) return;
    let cx = 0, cz = 0;
    for (const [x, z] of pts) (cx += x), (cz += z);
    cx /= pts.length;
    cz /= pts.length;
    if (opts.exclude?.some((e) => Math.hypot(cx - e.x, cz - e.z) < e.r)) return;
    let lo = Infinity, sum = 0;
    for (const [x, z] of pts) {
      const h = opts.height(x, z);
      lo = Math.min(lo, h);
      sum += h;
    }
    const ground = sum / pts.length;
    if (ground < 0.05) return; // footprint in the water: stale data or a pier, skip
    const y0 = lo - 0.4;
    const y1 = ground + rec.height;
    const r = hash(cx, cz);
    if (!rec.full) {
      const ch = get(mass, cx, cz);
      const c = MASSING_WALLS[Math.floor(r * MASSING_WALLS.length)]!;
      walls(ch, pts, y0, y1, c, null);
      flatRoof(ch, pts, y1, c.clone().multiplyScalar(0.92));
      stats.massing++;
      return;
    }
    const f = FACADES[rec.style] ?? FACADES[BuildingStyle.RES_BLOCK]!;
    const wall = f.walls[Math.floor(r * f.walls.length)]!.clone().multiplyScalar(0.94 + hash(cz, cx) * 0.12);
    const roofC = f.roofs[Math.floor(hash(cx * 3.1, cz) * f.roofs.length)]!;
    const ch = get(full, cx, cz);
    walls(ch, pts, y0, y1, wall, f);
    if (rec.roof === RoofShape.FLAT || !pitchedRoof(ch, pts, y1, rec.roof, roofC, wall)) {
      flatRoof(ch, pts, y1, rec.style === BuildingStyle.GLASS_TOWER ? roofC : wall.clone().multiplyScalar(0.88));
    }
    stats.full++;
  }

  const group = new THREE.Group();
  group.name = 'city';
  for (const [k, c] of full) {
    const m = c.build(`city:${k}`, true);
    if (m) {
      m.userData['cullDistance'] = 3200;
      group.add(m);
    }
  }
  for (const [k, c] of mass) {
    const m = c.build(`massing:${k}`, false);
    if (m) {
      m.userData['cullDistance'] = 9000;
      group.add(m);
    }
  }
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) stats.triangles += (o.geometry as THREE.BufferGeometry).getAttribute('position').count / 3;
  });
  return { group, stats };
}
