/**
 * Reader for the Phase 2 tile pyramid written by tools/geo/build.py:
 *
 *   public/world/<id>/base.ppz        overview grid of the whole zone, coast/reef outlines, tile index
 *   public/world/<id>/L1/<i>_<j>.ppz  2 048 m tiles at 16 m (land, reef, shallows) + buildings, trees
 *   public/world/<id>/L0/<i>_<j>.ppz  512 m tiles at 4 m (walkable zone only)
 *
 * Every file is a gzip-compressed PPW1 container ('PPW1' | u32 header length |
 * JSON header | padding to 8 | typed arrays). Grids are node-sampled (a value
 * exactly at x0 + i·cell), so neighbouring tiles share their edge samples.
 * Coordinates are island-local game metres (relative to the place's anchor).
 */
import { Zone } from '../geo/warp';
import { LandClass, type Flora } from './worldData';

interface LayerInfo {
  offset: number;
  bytes: number;
  dtype: string;
  count: number;
  quantum?: number;
  encoding?: 'deltaX';
  x0?: number;
  z0?: number;
  cell?: number;
  w?: number;
  h?: number;
}

interface Container<H> {
  header: H & { layers: Record<string, LayerInfo> };
  buffer: ArrayBuffer;
  base: number;
}

export async function inflate(data: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function parsePPW1<H>(buffer: ArrayBuffer): Container<H> {
  const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
  if (magic !== 'PPW1') throw new Error('not a PPW1 file');
  const len = new DataView(buffer).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len))) as Container<H>['header'];
  if ((header as { format?: number }).format !== 2) throw new Error(`unsupported world format ${String((header as { format?: number }).format)}`);
  return { header, buffer, base: 8 + len + ((8 - ((8 + len) % 8)) % 8) };
}

type Typed = Int16Array | Uint8Array | Uint16Array | Uint32Array | Float32Array;
const CTORS: Record<string, new (b: ArrayBuffer, o: number, n: number) => Typed> = {
  int16: Int16Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  uint32: Uint32Array,
  float32: Float32Array,
};

function array<T extends Typed>(c: Container<unknown>, name: string): T {
  const L = c.header.layers[name];
  if (!L) throw new Error(`missing layer ${name}`);
  const ctor = CTORS[L.dtype];
  if (!ctor) throw new Error(`unsupported dtype ${L.dtype}`);
  return new ctor(c.buffer, c.base + L.offset, L.count) as T;
}

/** Node-sampled height (metres) and land class grid. */
export class NodeGrid {
  constructor(
    readonly x0: number,
    readonly z0: number,
    readonly cell: number,
    readonly w: number,
    readonly h: number,
    readonly heights: Float32Array,
    readonly classes: Uint8Array,
  ) {}

  static read(c: Container<unknown>, prefix: string): NodeGrid {
    const L = c.header.layers[`${prefix}height`]!;
    const raw = array<Int16Array>(c, `${prefix}height`);
    const q = L.quantum ?? 0.05;
    const w = L.w!;
    const h = L.h!;
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      let acc = 0;
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        acc = L.encoding === 'deltaX' ? acc + raw[k]! : raw[k]!;
        out[k] = acc * q;
      }
    }
    return new NodeGrid(L.x0!, L.z0!, L.cell!, w, h, out, new Uint8Array(array<Uint8Array>(c, `${prefix}class`)));
  }

  get x1(): number {
    return this.x0 + (this.w - 1) * this.cell;
  }

  get z1(): number {
    return this.z0 + (this.h - 1) * this.cell;
  }

  contains(x: number, z: number): boolean {
    return x >= this.x0 && z >= this.z0 && x <= this.x1 && z <= this.z1;
  }

  at(i: number, j: number): number {
    return this.heights[j * this.w + i]!;
  }

  /** Bilinear height; clamped at the edges. */
  height(x: number, z: number): number {
    const fx = Math.min(this.w - 1.000001, Math.max(0, (x - this.x0) / this.cell));
    const fz = Math.min(this.h - 1.000001, Math.max(0, (z - this.z0) / this.cell));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * this.w + i;
    const H = this.heights;
    const a = H[k]!, b = H[k + 1]!, c = H[k + this.w]!, d = H[k + this.w + 1]!;
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  classAt(x: number, z: number): number {
    const i = Math.min(this.w - 1, Math.max(0, Math.round((x - this.x0) / this.cell)));
    const j = Math.min(this.h - 1, Math.max(0, Math.round((z - this.z0) / this.cell)));
    return this.classes[j * this.w + i]!;
  }
}

export interface BuildingRecord {
  points: Array<[number, number]>;
  height: number;
  style: number;
  roof: number;
  full: boolean;
}

/** A road centreline (island-local metres) and its class (see src/islands/roads.ts). */
export interface RoadRecord {
  cls: number;
  points: Array<[number, number]>;
}

export type Level = 'L0' | 'L1';

interface TileHeader {
  id: string;
  level: Level;
  i: number;
  j: number;
}

export class TileData {
  readonly grid: NodeGrid;

  constructor(
    readonly level: Level,
    readonly i: number,
    readonly j: number,
    readonly size: number,
    private readonly c: Container<TileHeader>,
  ) {
    this.grid = NodeGrid.read(c, '');
  }

  get centre(): [number, number] {
    return [(this.i + 0.5) * this.size, (this.j + 0.5) * this.size];
  }

  buildings(): BuildingRecord[] {
    if (!this.c.header.layers['buildings.meta']) return [];
    const meta = array<Uint16Array>(this.c, 'buildings.meta');
    const coords = array<Int16Array>(this.c, 'buildings.coords');
    const q = this.c.header.layers['buildings.coords']!.quantum ?? 0.05;
    const [cx, cz] = this.centre;
    const out: BuildingRecord[] = [];
    let o = 0;
    for (let b = 0; b < meta.length; b += 5) {
      const n = meta[b]!;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < n; i++, o += 2) points.push([cx + coords[o]! * q, cz + coords[o + 1]! * q]);
      out.push({ points, height: meta[b + 1]! / 20, style: meta[b + 2]!, roof: meta[b + 3]!, full: meta[b + 4] === 1 });
    }
    return out;
  }

  roads(): RoadRecord[] {
    if (!this.c.header.layers['roads.meta']) return [];
    const meta = array<Uint16Array>(this.c, 'roads.meta');
    const coords = array<Int16Array>(this.c, 'roads.coords');
    const q = this.c.header.layers['roads.coords']!.quantum ?? 0.05;
    const [cx, cz] = this.centre;
    const out: RoadRecord[] = [];
    let o = 0;
    for (let r = 0; r < meta.length; r += 2) {
      const n = meta[r]!;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < n; i++, o += 2) points.push([cx + coords[o]! * q, cz + coords[o + 1]! * q]);
      out.push({ cls: meta[r + 1]!, points });
    }
    return out;
  }

  trees(): Array<[number, number]> {
    if (!this.c.header.layers['trees.coords']) return [];
    const c = array<Int16Array>(this.c, 'trees.coords');
    const q = this.c.header.layers['trees.coords']!.quantum ?? 0.05;
    const [cx, cz] = this.centre;
    const out: Array<[number, number]> = [];
    for (let i = 0; i < c.length; i += 2) out.push([cx + c[i]! * q, cz + c[i + 1]! * q]);
    return out;
  }
}

export interface ZoneInfo {
  lon0: number;
  lat0: number;
  gx: number;
  gz: number;
  farScale: number;
  port: [number, number, number] | null;
}

interface BaseHeader {
  id: string;
  zone: ZoneInfo;
  flora: Flora;
  bbox: [number, number, number, number];
  walkableZone: [number, number, number, number];
  walkBounds: [number, number, number, number] | null;
  bounds: [number, number, number, number];
  dock: [number, number] | null;
  tiles: Record<Level, { size: number; cell: number; n: number; tiles: Array<[number, number, number]> }>;
  stats: Record<string, unknown>;
}

const url = (path: string): string => `${import.meta.env.BASE_URL}world/${path}`;

async function fetchPPZ(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url(path), signal ? { signal } : {});
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return inflate(await res.arrayBuffer());
}

/**
 * One place: the overview (always resident while the place is loaded) plus the tiles
 * the streamer has fetched. `height`/`classAt` answer from the finest data present.
 */
export class PlaceData {
  readonly overview: NodeGrid;
  readonly tiles: Record<Level, Map<string, TileData>> = { L0: new Map(), L1: new Map() };
  private readonly index: Record<Level, Set<string>>;
  /** Bytes fetched (compressed) for this place, for the memory/size report. */
  bytes = 0;

  constructor(
    readonly header: BaseHeader,
    private readonly c: Container<BaseHeader>,
  ) {
    this.overview = NodeGrid.read(c, 'overview.');
    this.index = {
      L0: new Set(header.tiles.L0.tiles.map(([i, j]) => `${i}_${j}`)),
      L1: new Set(header.tiles.L1.tiles.map(([i, j]) => `${i}_${j}`)),
    };
  }

  static async load(id: string, signal?: AbortSignal): Promise<PlaceData> {
    const buf = await fetchPPZ(`${id}/base.ppz`, signal);
    const c = parsePPW1<BaseHeader>(buf);
    const d = new PlaceData(c.header, c);
    d.bytes += buf.byteLength;
    return d;
  }

  get id(): string {
    return this.header.id;
  }

  get flora(): Flora {
    return this.header.flora;
  }

  /** The place's zone map (exact, 1:1 inside the port zone). */
  get zone(): Zone {
    return (this._zone ??= new Zone({ ...this.header.zone, id: this.header.id, polygon: [] }));
  }
  private _zone: Zone | undefined;

  /** Real lon/lat → island-local game metres (relative to the place anchor). */
  local(lon: number, lat: number): [number, number] {
    const z = this.zone;
    const [x, y] = z.realToGame(lon, lat);
    return [x - z.gx, y - z.gz];
  }

  /** Game metres per real metre at an island-local position. */
  scaleAt(x: number, z: number): number {
    const zn = this.zone;
    return zn.scaleAt(x + zn.gx, z + zn.gz);
  }

  levelInfo(level: Level): { size: number; cell: number; n: number } {
    return this.header.tiles[level];
  }

  has(level: Level, i: number, j: number): boolean {
    return this.index[level].has(`${i}_${j}`);
  }

  /** Tile indices of a level whose square lies within `radius` of (x, z). */
  tilesNear(level: Level, x: number, z: number, radius: number): Array<[number, number]> {
    const { size } = this.header.tiles[level];
    const out: Array<[number, number]> = [];
    const i0 = Math.floor((x - radius) / size), i1 = Math.floor((x + radius) / size);
    const j0 = Math.floor((z - radius) / size), j1 = Math.floor((z + radius) / size);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        if (!this.index[level].has(`${i}_${j}`)) continue;
        const dx = Math.max(i * size - x, 0, x - (i + 1) * size);
        const dz = Math.max(j * size - z, 0, z - (j + 1) * size);
        if (dx * dx + dz * dz <= radius * radius) out.push([i, j]);
      }
    return out;
  }

  async loadTile(level: Level, i: number, j: number, signal?: AbortSignal): Promise<TileData> {
    const key = `${i}_${j}`;
    const have = this.tiles[level].get(key);
    if (have) return have;
    const res = await fetch(url(`${this.id}/${level}/${key}.ppz`), signal ? { signal } : {});
    if (!res.ok) throw new Error(`${this.id}/${level}/${key}: HTTP ${res.status}`);
    const raw = await res.arrayBuffer();
    this.bytes += raw.byteLength;
    const t = new TileData(level, i, j, this.header.tiles[level].size, parsePPW1<TileHeader>(await inflate(raw)));
    this.tiles[level].set(key, t);
    return t;
  }

  dropTile(level: Level, i: number, j: number): void {
    this.tiles[level].delete(`${i}_${j}`);
  }

  private tileAt(level: Level, x: number, z: number): TileData | undefined {
    const s = this.header.tiles[level].size;
    return this.tiles[level].get(`${Math.floor(x / s)}_${Math.floor(z / s)}`);
  }

  /** Finest available height (metres) at island-local x/z. */
  height(x: number, z: number): number {
    const t = this.tileAt('L0', x, z) ?? this.tileAt('L1', x, z);
    return t ? t.grid.height(x, z) : this.overview.contains(x, z) ? this.overview.height(x, z) : -12;
  }

  classAt(x: number, z: number): number {
    const t = this.tileAt('L0', x, z) ?? this.tileAt('L1', x, z);
    return t ? t.grid.classAt(x, z) : this.overview.contains(x, z) ? this.overview.classAt(x, z) : LandClass.SEA;
  }

  /** Coast or reef outlines (island-local), for colliders and the chart. */
  rings(name: 'coast' | 'reef'): Array<Array<[number, number]>> {
    const counts = array<Uint32Array>(this.c, `${name}.counts`);
    const coords = array<Float32Array>(this.c, `${name}.coords`);
    const out: Array<Array<[number, number]>> = [];
    let o = 0;
    for (const n of counts) {
      const ring: Array<[number, number]> = [];
      for (let i = 0; i < n; i++, o += 2) ring.push([coords[o]!, coords[o + 1]!]);
      out.push(ring);
    }
    return out;
  }
}
