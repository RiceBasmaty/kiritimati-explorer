/**
 * The open world from world.json v2 (MAP-SPEC): every place drawn as a flat
 * silhouette from the index, and the nearest places streamed in as terrain
 * tiles whose detail follows the player. No loading screens: tiles are built
 * in a worker and replace each other only when ready.
 *
 * Only the current place and its nearest neighbour keep geometry in memory.
 */
import * as THREE from 'three';
import { decalMaterial, stylisedMaterial } from '../style/materials';

/** Roads sit on the ground: pulled forward in depth so they never flicker into it. */
const ROAD_MATERIAL = decalMaterial('roads', 1);
import { color, shade } from '../style/palette';
import { SEABED_LAYER } from '../kit/terrain';
import { type Collider, polygonCollider } from './colliders';
import { WorldCoords } from './coords';
import type { PlaceFile, PlaceHeader, WorldIndex } from './data/format';
import { PlaceTerrain, Surface } from './terrain/PlaceTerrain';
import type { WorkerIn, WorkerOut } from './terrain/terrain.worker';
import type { ShelteredRegion, WorldView } from './WorldView';

/** Tiles are this many metres square, aligned to the place origin. */
export const TILE = 256;
/** Node spacing by distance from the player to the tile (metres). */
const LODS: ReadonlyArray<readonly [number, number]> = [
  [160, 2],
  [480, 4],
  [1100, 8],
  [2400, 16],
  [Infinity, 32],
];
/** Places whose coast is nearer than this are streamed in (at most MAX_PLACES of them). */
const LOAD_WITHIN = 3000;
const UNLOAD_BEYOND = 4200;
const MAX_PLACES = 2;
const MAX_IN_FLIGHT = 3;

interface Tile {
  key: string;
  /** Place-local corner. */
  x0: number;
  y0: number;
  shown: number;
  pending: number;
  mesh: THREE.Mesh | null;
  empty: boolean;
}

interface LoadedPlace {
  header: PlaceHeader;
  file: PlaceFile;
  terrain: PlaceTerrain;
  group: THREE.Group;
  tiles: Tile[];
  colliders: Collider[];
  ready: boolean;
}

export interface OpenWorldOptions {
  /** Called when meshes change (the seabed map must re-render). */
  onChange?: () => void;
  /** Base URL of the world files (Vite base + "world/"). */
  base?: string;
}

export class OpenWorld implements WorldView {
  readonly coords: WorldCoords;
  readonly root = new THREE.Group();
  colliders: readonly Collider[] = [];
  sheltered: readonly ShelteredRegion[] = [];
  private readonly silhouettes = new Map<string, THREE.Mesh>();
  private readonly loaded = new Map<string, LoadedPlace>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly worker: Worker;
  private inFlight = 0;
  private acc = Infinity;
  private player = { x: 0, z: 0 };
  private waiters: Array<() => void> = [];
  /** Last tile build times (ms), for the debug panel. */
  readonly buildMs: number[] = [];

  static async load(scene: THREE.Scene, opts: OpenWorldOptions = {}): Promise<OpenWorld> {
    const base = opts.base ?? `${import.meta.env.BASE_URL}world/`;
    const res = await fetch(`${base}index.json`);
    if (!res.ok) throw new Error(`world index: HTTP ${res.status}`);
    const index = (await res.json()) as WorldIndex;
    const w = new OpenWorld(index, base, opts);
    scene.add(w.root);
    return w;
  }

  private constructor(
    readonly index: WorldIndex,
    private readonly base: string,
    private readonly opts: OpenWorldOptions,
  ) {
    this.coords = new WorldCoords(index.places);
    this.root.name = 'open-world';
    for (const p of index.places) {
      const m = silhouette(p);
      if (m) {
        this.silhouettes.set(p.id, m);
        this.root.add(m);
      }
    }
    this.worker = new Worker(new URL('./terrain/terrain.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerOut>) => this.onTile(e.data);
  }

  /** Terrain of a loaded place. */
  placeTerrain(id: string): PlaceTerrain | undefined {
    return this.loaded.get(id)?.terrain;
  }

  place(id: string): PlaceHeader | undefined {
    return this.index.places.find((p) => p.id === id);
  }

  /** The loaded place whose ground covers a world point, with the point in its frame. */
  private at(x: number, z: number): { p: LoadedPlace; lx: number; ly: number } | null {
    let best: { p: LoadedPlace; lx: number; ly: number } | null = null, bestD = Infinity;
    for (const p of this.loaded.values()) {
      const lx = x - p.header.x, ly = z - p.header.y;
      const [x0, y0, x1, y1] = p.header.bounds;
      const d = Math.max(x0 - lx, lx - x1, y0 - ly, ly - y1);
      if (d < TILE && d < bestD) [best, bestD] = [{ p, lx, ly }, d];
    }
    return best;
  }

  groundAt(x: number, z: number): number | undefined {
    const a = this.at(x, z);
    return a ? a.p.terrain.height(a.lx, a.ly) : undefined;
  }

  onRoad(x: number, z: number): boolean {
    const a = this.at(x, z);
    return !!a && a.p.terrain.sample(a.lx, a.ly).surface === Surface.Road;
  }

  roadDirection(x: number, z: number): number | null {
    const a = this.at(x, z);
    return a ? a.p.terrain.roadHeading(a.lx, a.ly) : null;
  }

  obstaclesNear(): readonly Collider[] {
    return [];
  }

  loadedCentres(): ReadonlyArray<{ x: number; z: number }> {
    return [...this.loaded.values()].map((p) => ({ x: p.header.x, z: p.header.y }));
  }

  loadedIds(): string[] {
    return [...this.loaded.keys()];
  }

  /** Places by distance from a world point to their coast (index outline), nearest first. */
  nearestPlaces(x: number, z: number): Array<{ header: PlaceHeader; d: number }> {
    return this.coords.maps
      .map((m) => ({ header: this.index.places.find((p) => p.id === m.place.id)!, b: m.boxDistance(x - m.place.x, z - m.place.y), m }))
      .sort((a, b) => a.b - b.b)
      .slice(0, 8)
      .map(({ header, m }) => ({ header, d: m.coastDistance(x - m.place.x, z - m.place.y) }))
      .sort((a, b) => a.d - b.d);
  }

  update(dt: number, _time: number, x: number, z: number): void {
    this.player = { x, z };
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    const near = this.nearestPlaces(x, z);
    const want = near.filter((n) => n.d < LOAD_WITHIN).slice(0, MAX_PLACES).map((n) => n.header.id);
    for (const id of want) if (!this.loaded.has(id) && !this.loading.has(id)) this.startLoad(id);
    for (const [id] of this.loaded) {
      const d = near.find((n) => n.header.id === id)?.d ?? Infinity;
      if (!want.includes(id) && d > UNLOAD_BEYOND) this.unload(id);
    }
    this.schedule();
  }

  private startLoad(id: string): void {
    const header = this.place(id)!;
    const job = (async () => {
      const res = await fetch(new URL(header.file, new URL(this.base, location.href)).href);
      if (!res.ok) throw new Error(`world ${id}: HTTP ${res.status}`);
      const file = (await res.json()) as PlaceFile;
      const terrain = new PlaceTerrain(header, file);
      this.worker.postMessage({ type: 'place', header, file } satisfies WorkerIn);
      const group = new THREE.Group();
      group.name = `place:${id}`;
      group.position.set(header.x, 0, header.y);
      for (const lake of lakeMeshes(terrain)) group.add(lake);
      this.root.add(group);
      const tiles: Tile[] = [];
      const [x0, y0, x1, y1] = header.bounds;
      const margin = 48;
      for (let ty = Math.floor((y0 - margin) / TILE) * TILE; ty < y1 + margin; ty += TILE)
        for (let tx = Math.floor((x0 - margin) / TILE) * TILE; tx < x1 + margin; tx += TILE)
          tiles.push({ key: `${tx},${ty}`, x0: tx, y0: ty, shown: 0, pending: 0, mesh: null, empty: false });
      const colliders = file.land.map((poly) => {
        const r = poly[0]!;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < r.length; i += 2) pts.push([r[i]!, r[i + 1]!]);
        return polygonCollider(pts, header.x, header.y);
      });
      this.loaded.set(id, { header, file, terrain, group, tiles, colliders, ready: false });
      this.refreshDerived();
    })()
      .catch((err: unknown) => console.error(err))
      .finally(() => this.loading.delete(id));
    this.loading.set(id, job);
  }

  private unload(id: string): void {
    const p = this.loaded.get(id);
    if (!p) return;
    for (const t of p.tiles) t.mesh?.geometry.dispose();
    p.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material !== stylisedMaterial && o.material !== ROAD_MATERIAL) (o.material as THREE.Material).dispose();
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.root.remove(p.group);
    this.loaded.delete(id);
    this.worker.postMessage({ type: 'drop', id } satisfies WorkerIn);
    const s = this.silhouettes.get(id);
    if (s) s.visible = true;
    this.refreshDerived();
    this.opts.onChange?.();
  }

  private refreshDerived(): void {
    this.colliders = [...this.loaded.values()].flatMap((p) => p.colliders);
    this.sheltered = [...this.loaded.values()].filter((p) => p.header.kind === 'atoll').map((p) => ({ x: p.header.x, z: p.header.y, radius: p.header.size * 0.5 }));
  }

  private lodFor(p: LoadedPlace, t: Tile): number {
    const px = this.player.x - p.header.x, pz = this.player.z - p.header.y;
    const dx = Math.max(t.x0 - px, 0, px - (t.x0 + TILE)), dz = Math.max(t.y0 - pz, 0, pz - (t.y0 + TILE));
    const d = Math.hypot(dx, dz);
    return LODS.find(([r]) => d < r)![1];
  }

  /** Ask the worker for the tiles whose detail is most out of date, nearest first. */
  private schedule(): void {
    if (this.inFlight >= MAX_IN_FLIGHT) return;
    const todo: Array<{ p: LoadedPlace; t: Tile; step: number; prio: number }> = [];
    for (const p of this.loaded.values())
      for (const t of p.tiles) {
        if (t.pending || t.empty) continue;
        const step = this.lodFor(p, t);
        if (step === t.shown) continue;
        // Unbuilt tiles first (no holes), then the finest wanted detail.
        todo.push({ p, t, step, prio: (t.shown ? 1000 : 0) + step });
      }
    todo.sort((a, b) => a.prio - b.prio);
    for (const { p, t, step } of todo) {
      if (this.inFlight >= MAX_IN_FLIGHT) break;
      // First build of a tile: coarse, fast, so the place appears at once; detail follows.
      const s = t.shown === 0 ? Math.max(step, 16) : step;
      t.pending = s;
      this.inFlight++;
      this.worker.postMessage({ type: 'tile', id: p.header.id, key: t.key, req: { x0: t.x0, y0: t.y0, size: TILE, step: s } } satisfies WorkerIn);
    }
  }

  private onTile(m: WorkerOut): void {
    if (m.type === 'ribbons') {
      const p = this.loaded.get(m.id);
      if (!p || !m.positions.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
      g.setAttribute('color', new THREE.BufferAttribute(m.colors, 3));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, ROAD_MATERIAL);
      mesh.name = `roads:${m.id}`;
      mesh.receiveShadow = true;
      p.group.add(mesh);
      return;
    }
    this.inFlight--;
    this.buildMs.push(m.ms);
    if (this.buildMs.length > 30) this.buildMs.shift();
    const p = this.loaded.get(m.id);
    const t = p?.tiles.find((x) => x.key === m.key);
    if (p && t) {
      const step = t.pending;
      t.pending = 0;
      t.shown = step;
      if (t.mesh) {
        t.mesh.geometry.dispose();
        p.group.remove(t.mesh);
        t.mesh = null;
      }
      if (m.positions.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
        g.setAttribute('color', new THREE.BufferAttribute(m.colors, 3));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, stylisedMaterial);
        mesh.name = `tile:${m.id}:${m.key}:${step}`;
        mesh.receiveShadow = true;
        mesh.layers.enable(SEABED_LAYER);
        mesh.matrixAutoUpdate = false;
        p.group.add(mesh);
        mesh.updateMatrixWorld(true);
        t.mesh = mesh;
      } else if (m.maxH < -11.5) t.empty = true;
      if (!p.ready && p.tiles.every((x) => x.shown || x.empty)) {
        p.ready = true;
        const s = this.silhouettes.get(m.id);
        if (s) s.visible = false;
      }
      this.opts.onChange?.();
    }
    this.schedule();
    this.checkSettled();
  }

  /** Everything requested so far is built at the detail the player's position wants. */
  private isSettled(): boolean {
    if (this.loading.size || this.inFlight) return false;
    for (const p of this.loaded.values()) for (const t of p.tiles) if (!t.empty && this.lodFor(p, t) !== t.shown) return false;
    return true;
  }

  private checkSettled(): void {
    if (!this.isSettled()) return;
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  settled(): Promise<void> {
    // Make sure loading has started for the current position.
    this.acc = Infinity;
    this.update(0, 0, this.player.x, this.player.z);
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      void Promise.all(this.loading.values()).then(() => {
        this.schedule();
        this.checkSettled();
      });
    });
  }

  /**
   * A spot on open water off a place's first stop, bow towards it: where the boat starts
   * when the game is opened with ?at=<place>. Searches rings around the stop for water
   * at least 2.5 m deep and 30 m from the coast.
   */
  spawnNear(id: string): { x: number; z: number; heading: number } | null {
    const p = this.place(id);
    const s = p?.stops[0];
    if (!p || !s) return null;
    const m = this.coords.maps.find((q) => q.place.id === id)!;
    for (let r = 20; r < 3000; r += 10) {
      const n = Math.max(16, Math.round(r / 8));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const lx = s.x + Math.sin(a) * r, ly = s.y - Math.cos(a) * r;
        if (m.coastDistance(lx, ly) < 30 + (p.kind === 'atoll' ? 20 : 0)) continue;
        if (p.lagoon && m.place.outline.length && insideLagoon(p.lagoon, lx, ly)) continue;
        return { x: p.x + lx, z: p.y + ly, heading: Math.atan2(s.x - lx, -(s.y - ly)) };
      }
    }
    return null;
  }

  /** Counts for the debug panel. */
  stats(): { places: number; tiles: number; triangles: number; pending: number } {
    let tiles = 0, tris = 0;
    for (const p of this.loaded.values())
      for (const t of p.tiles)
        if (t.mesh) {
          tiles++;
          tris += t.mesh.geometry.getAttribute('position').count / 3;
        }
    return { places: this.loaded.size, tiles, triangles: tris, pending: this.inFlight };
  }

  dispose(): void {
    for (const id of [...this.loaded.keys()]) this.unload(id);
    for (const s of this.silhouettes.values()) {
      s.geometry.dispose();
      (s.material as THREE.Material).dispose();
    }
    this.root.removeFromParent();
    this.worker.terminate();
  }
}

function insideLagoon(r: ArrayLike<number>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i]!, yi = r[i + 1]!, xj = r[j]!, yj = r[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A place seen from afar: its outline as a flat island just above the sea. */
function silhouette(p: PlaceHeader): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const r of p.outline) {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) pts.push(new THREE.Vector2(r[i]!, r[i + 1]!));
    if (pts.length < 3) continue;
    const tris = THREE.ShapeUtils.triangulateShape(pts, []);
    const pos: number[] = [];
    const h = p.kind === 'atoll' ? 1.2 : 2.5;
    for (const [a, b, c] of tris) for (const k of [a!, c!, b!]) pos.push(pts[k]!.x, h, pts[k]!.y);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geos.push(g);
  }
  if (!geos.length) return null;
  const pos = geos.flatMap((g) => Array.from(g.getAttribute('position').array));
  geos.forEach((g) => g.dispose());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Wind each triangle upward.
  const a = g.getAttribute('position');
  for (let i = 0; i < a.count; i += 3) {
    const ax = a.getX(i), az = a.getZ(i), bx = a.getX(i + 1), bz = a.getZ(i + 1), cx = a.getX(i + 2), cz = a.getZ(i + 2);
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) {
      a.setXYZ(i + 1, cx, a.getY(i + 2), cz);
      a.setXYZ(i + 2, bx, a.getY(i + 1), bz);
    }
  }
  g.computeVertexNormals();
  const col = shade(p.kind === 'atoll' ? 'sand' : 'foliageDark', 1);
  const colors = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) colors.set([col.r, col.g, col.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const m = new THREE.Mesh(g, stylisedMaterial);
  m.name = `silhouette:${p.id}`;
  m.position.set(p.x, 0, p.y);
  m.layers.enable(SEABED_LAYER);
  return m;
}

/** Flat water at each lake's level. */
function lakeMeshes(t: PlaceTerrain): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const col = color('shallowWater').clone().lerp(color('deepWater'), 0.45);
  t.file.lakes.forEach((poly, k) => {
    const ring = (r: ArrayLike<number>): THREE.Vector2[] => {
      const v: THREE.Vector2[] = [];
      for (let i = 0; i < r.length; i += 2) v.push(new THREE.Vector2(r[i]!, r[i + 1]!));
      return v;
    };
    const outer = ring(poly[0]!);
    const holes = poly.slice(1).map(ring);
    const tris = THREE.ShapeUtils.triangulateShape(outer, holes);
    const all = [outer, ...holes].flat();
    const level = t.lakeLevel[k]!;
    const pos: number[] = [];
    for (const [a, b, c] of tris) {
      const A = all[a!]!, B = all[b!]!, C = all[c!]!;
      // Upward winding (y up, z south).
      const up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
      for (const P of up ? [A, B, C] : [A, C, B]) pos.push(P.x, level, P.y);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const colors = new Float32Array(pos.length);
    for (let i = 0; i < colors.length; i += 3) colors.set([col.r, col.g, col.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const m = new THREE.Mesh(g, stylisedMaterial);
    m.name = `lake:${t.header.id}:${k}`;
    out.push(m);
  });
  return out;
}
