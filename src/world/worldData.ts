/**
 * Reader for baked island files (`public/world/<id>.bin`, written by
 * tools/geo/build.py) and the chart index (`public/world/chart.json`).
 *
 * PPW1 container: 'PPW1' | u32 header length | JSON header | padding to 8 |
 * typed arrays at the offsets the header lists. Everything is island-local
 * game units (the island is placed at its `gamePos`).
 */
import { Projection, type ProjectionParams } from './projection';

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

interface LayerInfo {
  offset: number;
  bytes: number;
  dtype: string;
  count: number;
  quantum?: number;
  x0?: number;
  z0?: number;
  cell?: number;
  w?: number;
  h?: number;
}

interface Header {
  format: number;
  id: string;
  projection: ProjectionParams;
  flora: Flora;
  bounds: [number, number, number, number];
  dock: [number, number] | null;
  fixtures: Array<[number, number, number, number]>;
  layers: Record<string, LayerInfo>;
}

export class HeightGrid {
  constructor(
    readonly x0: number,
    readonly z0: number,
    readonly cell: number,
    readonly w: number,
    readonly h: number,
    private readonly heights: Int16Array,
    private readonly quantum: number,
    readonly classes: Uint8Array,
  ) {}

  contains(x: number, z: number, margin = 0): boolean {
    return x >= this.x0 + margin && z >= this.z0 + margin && x <= this.x0 + this.w * this.cell - margin && z <= this.z0 + this.h * this.cell - margin;
  }

  /** Bilinear height at island-local x/z (cell centres are the samples). */
  height(x: number, z: number): number {
    const fx = Math.min(this.w - 1, Math.max(0, (x - this.x0) / this.cell - 0.5));
    const fz = Math.min(this.h - 1, Math.max(0, (z - this.z0) / this.cell - 0.5));
    const i = Math.min(this.w - 2, Math.floor(fx));
    const j = Math.min(this.h - 2, Math.floor(fz));
    const tx = fx - i;
    const tz = fz - j;
    const q = this.quantum;
    const a = this.heights[j * this.w + i]! * q;
    const b = this.heights[j * this.w + i + 1]! * q;
    const c = this.heights[(j + 1) * this.w + i]! * q;
    const d = this.heights[(j + 1) * this.w + i + 1]! * q;
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  classAt(x: number, z: number): number {
    const i = Math.min(this.w - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
    const j = Math.min(this.h - 1, Math.max(0, Math.floor((z - this.z0) / this.cell)));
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

export class IslandData {
  readonly projection: Projection;
  readonly coarse: HeightGrid;
  readonly fine: HeightGrid;

  constructor(
    readonly header: Header,
    private readonly buffer: ArrayBuffer,
    private readonly base: number,
  ) {
    this.projection = new Projection(header.projection);
    this.coarse = this.grid('coarse');
    this.fine = this.grid('fine');
  }

  static parse(buffer: ArrayBuffer): IslandData {
    const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
    if (magic !== 'PPW1') throw new Error('not a PPW1 island file');
    const len = new DataView(buffer).getUint32(4, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len))) as Header;
    if (header.format !== 1) throw new Error(`unsupported island format ${header.format}`);
    const base = 8 + len + ((8 - ((8 + len) % 8)) % 8);
    return new IslandData(header, buffer, base);
  }

  static async load(id: string, signal?: AbortSignal): Promise<IslandData> {
    const res = await fetch(`${import.meta.env.BASE_URL}world/${id}.bin`, signal ? { signal } : {});
    if (!res.ok) throw new Error(`island data ${id}: HTTP ${res.status}`);
    return IslandData.parse(await res.arrayBuffer());
  }

  has(name: string): boolean {
    return name in this.header.layers;
  }

  private array<T extends Int16Array | Uint8Array | Uint16Array | Uint32Array | Float32Array>(name: string): T {
    const L = this.header.layers[name];
    if (!L) throw new Error(`missing layer ${name}`);
    const ctor = { int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, float32: Float32Array }[L.dtype];
    if (!ctor) throw new Error(`unsupported dtype ${L.dtype}`);
    return new ctor(this.buffer, this.base + L.offset, L.count) as T;
  }

  private grid(prefix: string): HeightGrid {
    const L = this.header.layers[`${prefix}.height`]!;
    return new HeightGrid(L.x0!, L.z0!, L.cell!, L.w!, L.h!, this.array<Int16Array>(`${prefix}.height`), L.quantum ?? 0.02, this.array<Uint8Array>(`${prefix}.class`));
  }

  /** Best available height: fine grid inside the walkable zone, coarse elsewhere. */
  height(x: number, z: number): number {
    if (this.fine.contains(x, z, this.fine.cell)) return this.fine.height(x, z);
    return this.coarse.height(x, z);
  }

  classAt(x: number, z: number): number {
    if (this.fine.contains(x, z)) return this.fine.classAt(x, z);
    return this.coarse.classAt(x, z);
  }

  /** Polygon rings (outer boundaries) of a vector layer: 'coast' or 'reef'. */
  rings(name: 'coast' | 'reef'): Array<Array<[number, number]>> {
    const counts = this.array<Uint32Array>(`${name}.counts`);
    const coords = this.array<Float32Array>(`${name}.coords`);
    const out: Array<Array<[number, number]>> = [];
    let o = 0;
    for (const n of counts) {
      const ring: Array<[number, number]> = [];
      for (let i = 0; i < n; i++, o += 2) ring.push([coords[o]!, coords[o + 1]!]);
      out.push(ring);
    }
    return out;
  }

  buildings(): BuildingRecord[] {
    if (!this.has('buildings.meta')) return [];
    const meta = this.array<Uint16Array>('buildings.meta');
    const coords = this.array<Int16Array>('buildings.coords');
    const q = this.header.layers['buildings.coords']!.quantum ?? 0.05;
    const out: BuildingRecord[] = [];
    let o = 0;
    for (let b = 0; b < meta.length; b += 5) {
      const n = meta[b]!;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < n; i++, o += 2) points.push([coords[o]! * q, coords[o + 1]! * q]);
      out.push({ points, height: meta[b + 1]! / 20, style: meta[b + 2]!, roof: meta[b + 3]!, full: meta[b + 4] === 1 });
    }
    return out;
  }

  trees(): Array<[number, number]> {
    if (!this.has('trees.coords')) return [];
    const c = this.array<Int16Array>('trees.coords');
    const q = this.header.layers['trees.coords']!.quantum ?? 0.05;
    const out: Array<[number, number]> = [];
    for (let i = 0; i < c.length; i += 2) out.push([c[i]! * q, c[i + 1]! * q]);
    return out;
  }
}

/** Chart index: simplified world-space coastlines of every place (one small file, loaded at boot). */
export interface ChartPlace {
  /** World-space rings, each flattened as [x0, z0, x1, z1, …]. */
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
