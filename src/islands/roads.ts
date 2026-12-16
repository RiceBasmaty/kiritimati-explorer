/**
 * Roads from the baked tiles (Overture transportation segments), draped on the
 * terrain as flat ribbons: a pale footpath strip, the asphalt on top of it, and
 * a dashed centre line on the bigger roads. One mesh per layer per tile, so a
 * tile costs at most three draw calls. Depth order between the layers comes from
 * polygon offset, so crossings never flicker.
 *
 * Classes (shared with tools/geo/build.py ROAD_CLASS):
 *   0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary,
 *   5 residential / unclassified / living street, 6 service, 7 pedestrian
 */
import * as THREE from 'three';
import { decalMaterial } from '../style/materials';
import { shade } from '../style/palette';
import type { RoadRecord } from '../world/placeData';

/** Carriageway width (m) per class. Pedestrian streets are all paving. */
export const ROAD_WIDTH = [20, 15, 12.5, 11, 9.5, 7.5, 4.5, 6] as const;
/** Footpath on each side (m). */
export const ROAD_PATH = [1, 1.5, 3, 3, 2.8, 2.4, 0, 0] as const;
const CENTRE_LINE_MAX_CLASS = 4;
/** Metres above the terrain: enough to clear the gap between L1 and L0 heights. */
const LIFT = 0.3;
/** Longest edge along a road before it is split, so it follows the ground. */
const STEP = 6;

const MATERIALS = {
  path: decalMaterial('road-path', 0),
  asphalt: decalMaterial('road-asphalt', 1),
  line: decalMaterial('road-line', 2),
};
const COLOUR = {
  path: shade('sand', 0.9, 'rock', 0.4),
  paving: shade('sand', 0.94, 'rock', 0.25),
  asphalt: shade('rock', 0.62, 'ink', 0.32),
  line: shade('whitewash', 0.95),
};

type Height = (x: number, z: number) => number;

class Ribbon {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /** A strip `half` metres either side of the line; `every` > 1 leaves gaps (dashes). */
  add(pts: ReadonlyArray<[number, number]>, half: number, height: Height, c: THREE.Color, every = 1): void {
    const n = pts.length;
    let prevPair = -1;
    for (let i = 0; i < n; i++) {
      const [x, z] = pts[i]!;
      const [ax, az] = pts[Math.max(0, i - 1)]!;
      const [bx, bz] = pts[Math.min(n - 1, i + 1)]!;
      let tx = bx - ax;
      let tz = bz - az;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      // Mitre: widen at bends so the edges stay parallel (capped at sharp turns).
      let k = 1;
      if (i > 0 && i < n - 1) {
        const [px, pz] = pts[i - 1]!;
        const sl = Math.hypot(x - px, z - pz) || 1;
        const cos = ((x - px) * tx + (z - pz) * tz) / sl;
        k = 1 / Math.max(0.5, cos);
      }
      // Ends stick out a little so pieces and junctions overlap.
      const ext = i === 0 ? -half * 0.5 : i === n - 1 ? half * 0.5 : 0;
      const cx = x + tx * ext;
      const cz = z + tz * ext;
      const nx = -tz * half * k;
      const nz = tx * half * k;
      const base = this.pos.length / 3;
      for (const s of [-1, 1]) {
        const vx = cx + nx * s;
        const vz = cz + nz * s;
        this.pos.push(vx, height(vx, vz) + LIFT, vz);
        this.col.push(c.r, c.g, c.b);
      }
      if (prevPair >= 0 && (every === 1 || (i - 1) % every === 0)) {
        // Counter-clockwise seen from above (normals up).
        this.idx.push(prevPair, prevPair + 1, base, prevPair + 1, base + 1, base);
      }
      prevPair = base;
    }
  }

  mesh(name: string, material: THREE.Material): THREE.Mesh | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.name = name;
    m.receiveShadow = true;
    return m;
  }
}

/** Points no further apart than STEP (ground-following). */
function resample(points: ReadonlyArray<[number, number]>, step = STEP): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (i > 0) {
      const q = points[i - 1]!;
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const n = Math.floor(d / step);
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        out.push([q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]);
      }
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

/** The road meshes of one tile (island-local), or null when it has none. */
export function buildRoads(roads: readonly RoadRecord[], height: Height): THREE.Group | null {
  if (!roads.length) return null;
  const path = new Ribbon();
  const asphalt = new Ribbon();
  const line = new Ribbon();
  for (const r of roads) {
    const pts = resample(r.points);
    if (pts.length < 2) continue;
    const w = ROAD_WIDTH[r.cls] ?? 7;
    const side = ROAD_PATH[r.cls] ?? 0;
    if (r.cls === 7) {
      path.add(pts, w / 2, height, COLOUR.paving);
      continue;
    }
    if (side > 0) path.add(pts, w / 2 + side, height, COLOUR.path);
    asphalt.add(pts, w / 2, height, COLOUR.asphalt);
    if (r.cls <= CENTRE_LINE_MAX_CLASS) line.add(resample(r.points, 3), 0.12, height, COLOUR.line, 2);
  }
  const group = new THREE.Group();
  group.name = 'roads';
  for (const m of [path.mesh('road-path', MATERIALS.path), asphalt.mesh('road-asphalt', MATERIALS.asphalt), line.mesh('road-line', MATERIALS.line)]) {
    if (m) group.add(m);
  }
  return group.children.length ? group : null;
}

/**
 * Road segments in a coarse hash grid, to keep plants off the carriageway.
 * Tiles add their roads when they load and remove them when they drop.
 */
export class RoadIndex {
  private static readonly CELL = 32;
  private readonly cells = new Map<string, Array<{ owner: string; s: Float32Array }>>();
  private readonly owners = new Map<string, string[]>();

  add(owner: string, roads: readonly RoadRecord[]): void {
    const keys: string[] = [];
    const C = RoadIndex.CELL;
    for (const r of roads) {
      const half = (ROAD_WIDTH[r.cls] ?? 7) / 2;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, az] = r.points[i - 1]!;
        const [bx, bz] = r.points[i]!;
        const s = new Float32Array([ax, az, bx, bz, half]);
        const i0 = Math.floor((Math.min(ax, bx) - half) / C);
        const i1 = Math.floor((Math.max(ax, bx) + half) / C);
        const j0 = Math.floor((Math.min(az, bz) - half) / C);
        const j1 = Math.floor((Math.max(az, bz) + half) / C);
        for (let ci = i0; ci <= i1; ci++)
          for (let cj = j0; cj <= j1; cj++) {
            const k = `${ci},${cj}`;
            let list = this.cells.get(k);
            if (!list) this.cells.set(k, (list = []));
            list.push({ owner, s });
            keys.push(k);
          }
      }
    }
    this.owners.set(owner, keys);
  }

  remove(owner: string): void {
    const keys = this.owners.get(owner);
    if (!keys) return;
    this.owners.delete(owner);
    for (const k of new Set(keys)) {
      const list = this.cells.get(k);
      if (!list) continue;
      const left = list.filter((e) => e.owner !== owner);
      if (left.length) this.cells.set(k, left);
      else this.cells.delete(k);
    }
  }

  /** Direction (radians, 0 = north/-z, clockwise) of the nearest carriageway at x/z, or null off the road. */
  direction(x: number, z: number): number | null {
    const C = RoadIndex.CELL;
    const list = this.cells.get(`${Math.floor(x / C)},${Math.floor(z / C)}`);
    if (!list) return null;
    let best = Infinity;
    let dir: number | null = null;
    for (const { s } of list) {
      const [ax, az, bx, bz, half] = s as unknown as [number, number, number, number, number];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d2 = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d2 < half * half && d2 < best) {
        best = d2;
        dir = Math.atan2(dx, -dz);
      }
    }
    return dir;
  }

  /** True when x/z is on a carriageway (widened by `margin` metres). */
  onRoad(x: number, z: number, margin = 0): boolean {
    const C = RoadIndex.CELL;
    const list = this.cells.get(`${Math.floor(x / C)},${Math.floor(z / C)}`);
    if (!list) return false;
    for (const { s } of list) {
      const [ax, az, bx, bz, half] = s as unknown as [number, number, number, number, number];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const ex = ax + dx * t - x;
      const ez = az + dz * t - z;
      const r = half + margin;
      if (ex * ex + ez * ez < r * r) return true;
    }
    return false;
  }
}
