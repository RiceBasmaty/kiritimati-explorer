/**
 * The open world from world.json v2 (MAP-SPEC): every place drawn as a flat
 * silhouette from the index, and the nearest places streamed in as terrain
 * tiles whose detail follows the player. No loading screens: tiles are built
 * in a worker and replace each other only when ready.
 *
 * Only the current place and its nearest neighbour keep geometry in memory.
 */
import * as THREE from 'three';
import { paletteFor } from '../palettes';
import { setLodRanges, terrainDepthMaterial, terrainMaterial, terrainUniforms } from '../render/terrainMaterial';
import { stylisedMaterial } from '../style/materials';
import { color, shade } from '../style/palette';
import { SEABED_LAYER } from '../kit/terrain';
import { type Collider, polygonCollider } from './colliders';
import { Vegetation } from './scatter/Vegetation';
import { WorldCoords } from './coords';
import type { PlaceFile, PlaceHeader, WorldIndex } from './data/format';
import { PlaceTerrain, Surface } from './terrain/PlaceTerrain';
import type { WorkerIn, WorkerOut } from './terrain/terrain.worker';
import type { ShelteredRegion, WaterHere, WhereIs, WorldView } from './WorldView';

/** The smallest tile, in metres, aligned to the place origin. */
export const TILE = 128;
/** Root quadtree blocks: tiles are this size far away and split towards the player. */
const ROOT = 2048;
/**
 * Detail by distance from the player to a tile (metres): node spacing, and the largest
 * tile that may carry it (64 cells across). Nothing coarser than 8 m within 500 m. Each
 * vertex eases to the next coarser detail before its ring ends (terrainMaterial), so
 * swaps do not pop.
 */
const LODS: ReadonlyArray<readonly [number, number, number]> = [
  [70, 2, 128],
  [200, 4, 256],
  [500, 8, 512],
  [1200, 16, 1024],
  [2800, 32, 2048],
  [Infinity, 64, 2048],
];
setLodRanges(LODS);
/** Places whose coast is nearer than this are streamed in (at most MAX_PLACES of them). */
const LOAD_WITHIN = 3000;
const UNLOAD_BEYOND = 4200;
const MAX_PLACES = 2;
const MAX_IN_FLIGHT = 3;

/** One quadtree leaf at one detail: key "size:x0:y0:step". */
interface Tile {
  key: string;
  /** Place-local corner and size. */
  x0: number;
  y0: number;
  size: number;
  step: number;
  state: 'pending' | 'ready';
  mesh: THREE.Mesh | null;
}

interface LoadedPlace {
  header: PlaceHeader;
  file: PlaceFile;
  terrain: PlaceTerrain;
  group: THREE.Group;
  /** Every tile built or being built, by key. */
  tiles: Map<string, Tile>;
  /** Keys of the leaves the player's position wants, from the last schedule. */
  wanted: Set<string>;
  /** Root blocks that touch the place (place-local corners). */
  roots: Array<[number, number]>;
  /** Blocks ("size:x0:y0") known to be all deep water: never built again. */
  empty: Set<string>;
  colliders: Collider[];
  ready: boolean;
  material: THREE.Material;
}

export interface OpenWorldOptions {
  /** Called when meshes change (the seabed map must re-render). */
  onChange?: () => void;
  /** Base URL of the world files (Vite base + "world/"). */
  base?: string;
  /** For baking plant impostors; without it far plants are not drawn. */
  renderer?: THREE.WebGLRenderer;
}

export class OpenWorld implements WorldView {
  readonly coords: WorldCoords;
  readonly root = new THREE.Group();
  colliders: readonly Collider[] = [];
  sheltered: readonly ShelteredRegion[] = [];
  private readonly silhouettes = new Map<string, THREE.Mesh>();
  /** Silhouettes further than this are hidden (m): the game sets it to the fog's far distance. */
  silhouetteRange = Infinity;
  private readonly loaded = new Map<string, LoadedPlace>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly worker: Worker;
  readonly vegetation: Vegetation;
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
    this.vegetation = new Vegetation(opts.renderer ?? null);
    this.root.add(this.vegetation.group);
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

  waterAt(x: number, z: number): WaterHere | undefined {
    const a = this.at(x, z);
    if (!a) return { level: 0, kind: 'sea' };
    const w = a.p.terrain.sample(a.lx, a.ly).water;
    return w ? { level: w.level, kind: w.kind } : undefined;
  }

  surfaceAt(x: number, z: number): Surface | undefined {
    const a = this.at(x, z);
    return a ? a.p.terrain.sample(a.lx, a.ly).surface : undefined;
  }

  /** Within this distance of a place's coast, the HUD names the place (m). */
  private static readonly NEAR_PLACE = 1500;

  whereIs(x: number, z: number): WhereIs | null {
    let best: WhereIs | null = null;
    let bestD = OpenWorld.NEAR_PLACE;
    for (const { header, d } of this.nearestPlaces(x, z)) {
      if (d > bestD) continue;
      const lx = x - header.x, ly = z - header.y;
      let stop = header.stops[0];
      let sd = Infinity;
      for (const s of header.stops) {
        const e = Math.hypot(s.x - lx, s.y - ly);
        if (e < sd) (sd = e), (stop = s);
      }
      if (!stop) continue;
      const loaded = this.loaded.get(header.id);
      const ashore = loaded ? loaded.terrain.coast.inside(lx, ly) : d <= 0;
      best = { place: header.name, stop: stop.name, stopDistance: sd, ashore };
      bestD = d;
    }
    return best;
  }

  onRoad(x: number, z: number): boolean {
    const a = this.at(x, z);
    return !!a && a.p.terrain.sample(a.lx, a.ly).surface === Surface.Road;
  }

  roadDirection(x: number, z: number): number | null {
    const a = this.at(x, z);
    return a ? a.p.terrain.roadHeading(a.lx, a.ly) : null;
  }

  /** Trees and boulders near a world point (buildings and landmarks will join them). */
  obstaclesNear(x: number, z: number, r: number): readonly Collider[] {
    return this.vegetation.obstaclesNear(x, z, r);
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
    this.vegetation.update(dt, x, z);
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
    // Silhouettes past the fog are invisible anyway: skip their draw calls.
    for (const m of this.coords.maps) {
      const sil = this.silhouettes.get(m.place.id);
      if (sil) sil.visible = !this.loaded.get(m.place.id)?.ready && m.boxDistance(x - m.place.x, z - m.place.y) < this.silhouetteRange;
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
      this.vegetation.addPlace(header, file);
      const group = new THREE.Group();
      group.name = `place:${id}`;
      group.position.set(header.x, 0, header.y);
      for (const lake of lakeMeshes(terrain)) group.add(lake);
      const rivers = riverMesh(terrain);
      if (rivers) group.add(rivers);
      this.root.add(group);
      const roots: Array<[number, number]> = [];
      const [x0, y0, x1, y1] = header.bounds;
      const margin = 48;
      for (let ty = Math.floor((y0 - margin) / ROOT) * ROOT; ty < y1 + margin; ty += ROOT)
        for (let tx = Math.floor((x0 - margin) / ROOT) * ROOT; tx < x1 + margin; tx += ROOT) roots.push([tx, ty]);
      const colliders = file.land.map((poly) => {
        const r = poly[0]!;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < r.length; i += 2) pts.push([r[i]!, r[i + 1]!]);
        return polygonCollider(pts, header.x, header.y);
      });
      this.loaded.set(id, { header, file, terrain, group, tiles: new Map(), wanted: new Set(), roots, empty: new Set(), colliders, ready: false, material: terrainMaterial(paletteFor(header)) });
      this.refreshDerived();
    })()
      .catch((err: unknown) => console.error(err))
      .finally(() => this.loading.delete(id));
    this.loading.set(id, job);
  }

  private unload(id: string): void {
    const p = this.loaded.get(id);
    if (!p) return;
    for (const t of p.tiles.values()) t.mesh?.geometry.dispose();
    p.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material !== stylisedMaterial && o.material !== WATER_MATERIAL && !(o.material as THREE.Material).name.startsWith('terrain:')) (o.material as THREE.Material).dispose();
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.root.remove(p.group);
    this.loaded.delete(id);
    this.worker.postMessage({ type: 'drop', id } satisfies WorkerIn);
    this.vegetation.dropPlace(id);
    const s = this.silhouettes.get(id);
    if (s) s.visible = true;
    this.refreshDerived();
    this.opts.onChange?.();
  }

  private refreshDerived(): void {
    this.colliders = [...this.loaded.values()].flatMap((p) => p.colliders);
    this.sheltered = [...this.loaded.values()].filter((p) => p.header.kind === 'atoll').map((p) => ({ x: p.header.x, z: p.header.y, radius: p.header.size * 0.5 }));
  }

  /** The quadtree leaves the player's position wants for a place. */
  private desired(p: LoadedPlace): Tile[] {
    const px = this.player.x - p.header.x, pz = this.player.z - p.header.y;
    const [bx0, by0, bx1, by1] = p.header.bounds;
    const margin = 48;
    const out: Tile[] = [];
    const visit = (x0: number, y0: number, size: number): void => {
      // Skip blocks that do not reach the place (plus its shelf), or are all deep water.
      if (x0 > bx1 + margin || x0 + size < bx0 - margin || y0 > by1 + margin || y0 + size < by0 - margin) return;
      const block = `${size}:${x0}:${y0}`;
      if (p.empty.has(block)) return;
      const dx = Math.max(x0 - px, 0, px - (x0 + size)), dz = Math.max(y0 - pz, 0, pz - (y0 + size));
      const [, step, maxSize] = LODS.find(([r]) => Math.hypot(dx, dz) < r)!;
      if (size > maxSize) {
        const h = size / 2;
        visit(x0, y0, h);
        visit(x0 + h, y0, h);
        visit(x0, y0 + h, h);
        visit(x0 + h, y0 + h, h);
        return;
      }
      out.push({ key: `${block}:${step}`, x0, y0, size, step, state: 'pending', mesh: null });
    };
    for (const [x, y] of p.roots) visit(x, y, ROOT);
    return out;
  }

  /** Bring every loaded place's tiles towards what the player's position wants, nearest first. */
  private schedule(): void {
    const todo: Array<{ p: LoadedPlace; t: Tile; d: number; covered: boolean }> = [];
    for (const p of this.loaded.values()) {
      const want = this.desired(p);
      p.wanted = new Set(want.map((t) => t.key));
      const px = this.player.x - p.header.x, pz = this.player.z - p.header.y;
      for (const t of want) {
        if (p.tiles.has(t.key)) continue;
        todo.push({ p, t, d: Math.hypot(t.x0 + t.size / 2 - px, t.y0 + t.size / 2 - pz), covered: this.covered(p, t) });
      }
      this.retire(p);
    }
    // Ground with nothing drawn on it yet first (no holes), then the nearest.
    todo.sort((a, b) => Number(a.covered) - Number(b.covered) || a.d - b.d);
    for (const { p, t } of todo) {
      if (this.inFlight >= MAX_IN_FLIGHT) break;
      p.tiles.set(t.key, t);
      this.inFlight++;
      this.worker.postMessage({ type: 'tile', id: p.header.id, key: t.key, req: { x0: t.x0, y0: t.y0, size: t.size, step: t.step } } satisfies WorkerIn);
    }
  }

  /** Is a ready tile already drawing some of this tile's ground? */
  private covered(p: LoadedPlace, t: Tile): boolean {
    for (const o of p.tiles.values()) if (o.state === 'ready' && overlaps(o, t)) return true;
    return false;
  }

  /**
   * Drop tiles nobody wants any more, but only once the wanted tiles over their ground are
   * ready: the old detail stays on screen until the new one replaces it.
   */
  private retire(p: LoadedPlace): void {
    const notReady = [...p.wanted].filter((k) => p.tiles.get(k)?.state !== 'ready').map(parseKey);
    let changed = false;
    for (const [k, t] of p.tiles) {
      if (p.wanted.has(k) || t.state === 'pending') continue;
      if (notReady.some((w) => !p.empty.has(`${w.size}:${w.x0}:${w.y0}`) && overlaps(w, t))) continue;
      if (t.mesh) {
        t.mesh.geometry.dispose();
        p.group.remove(t.mesh);
      }
      p.tiles.delete(k);
      changed = true;
    }
    if (changed) this.opts.onChange?.();
  }

  private onTile(m: WorkerOut): void {
    this.inFlight--;
    this.buildMs.push(m.ms);
    if (this.buildMs.length > 30) this.buildMs.shift();
    const p = this.loaded.get(m.id);
    const t = p?.tiles.get(m.key);
    if (p && t) {
      t.state = 'ready';
      if (m.index.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
        g.setAttribute('morph', new THREE.BufferAttribute(m.morph, 2));
        g.setAttribute('ground', new THREE.BufferAttribute(m.ground, 4, true));
        g.setAttribute('shore', new THREE.BufferAttribute(m.shore, 4, true));
        g.setAttribute('paint', new THREE.BufferAttribute(m.paint, 4));
        g.setIndex(new THREE.BufferAttribute(m.index, 1));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, p.material);
        mesh.name = `tile:${m.id}:${m.key}`;
        mesh.receiveShadow = true;
        // Near tiles cast too (hills shade valleys at a low sun); far ones lie past the cascades.
        if (t.size <= 256) {
          mesh.castShadow = true;
          mesh.customDepthMaterial = terrainDepthMaterial();
        }
        mesh.layers.enable(SEABED_LAYER);
        mesh.matrixAutoUpdate = false;
        // Detail is centred on the player, in render space (the scene moves with the floating origin).
        mesh.onBeforeRender = (_r, scene) => terrainUniforms.uLodCenter.value.set(this.player.x + scene.position.x, this.player.z + scene.position.z);
        p.group.add(mesh);
        mesh.updateMatrixWorld(true);
        t.mesh = mesh;
      } else if (m.maxH < -11.5 && p.terrain.coast.dist(t.x0 + t.size / 2, t.y0 + t.size / 2, t.size) >= t.size * 0.71 + 8) {
        // Deep water, and no coast anywhere in the block (an islet could hide between nodes).
        p.empty.add(`${t.size}:${t.x0}:${t.y0}`);
      }
      if (!p.ready && this.placeSettled(p)) {
        p.ready = true;
        const sil = this.silhouettes.get(m.id);
        if (sil) sil.visible = false;
      }
      this.opts.onChange?.();
    }
    this.schedule();
    this.checkSettled();
  }

  /** All wanted tiles of a place are ready (or known empty). */
  private placeSettled(p: LoadedPlace): boolean {
    for (const k of p.wanted) {
      const w = parseKey(k);
      if (p.tiles.get(k)?.state !== 'ready' && !p.empty.has(`${w.size}:${w.x0}:${w.y0}`)) return false;
    }
    return true;
  }

  /** Everything requested so far is built at the detail the player's position wants. */
  private isSettled(): boolean {
    if (this.loading.size || this.inFlight) return false;
    for (const p of this.loaded.values()) {
      if (!this.placeSettled(p)) return false;
      // Old tiles still waiting to be retired would overlap the new ones.
      for (const k of p.tiles.keys()) if (!p.wanted.has(k)) return false;
    }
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
  stats(): { places: number; tiles: number; triangles: number; pending: number; plants: ReturnType<Vegetation['stats']> } {
    let tiles = 0, tris = 0;
    for (const p of this.loaded.values())
      for (const t of p.tiles.values())
        if (t.mesh) {
          tiles++;
          tris += (t.mesh.geometry.index?.count ?? 0) / 3;
        }
    return { places: this.loaded.size, tiles, triangles: tris, pending: this.inFlight, plants: this.vegetation.stats() };
  }

  dispose(): void {
    for (const id of [...this.loaded.keys()]) this.unload(id);
    for (const s of this.silhouettes.values()) {
      s.geometry.dispose();
      (s.material as THREE.Material).dispose();
    }
    this.root.removeFromParent();
    this.worker.terminate();
    this.vegetation.dispose();
  }
}

function parseKey(k: string): { x0: number; y0: number; size: number } {
  const [size, x0, y0] = k.split(':').map(Number) as [number, number, number];
  return { x0, y0, size };
}

function overlaps(a: { x0: number; y0: number; size: number }, b: { x0: number; y0: number; size: number }): boolean {
  return a.x0 < b.x0 + b.size && b.x0 < a.x0 + a.size && a.y0 < b.y0 + b.size && b.y0 < a.y0 + a.size;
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

/** Lakes and rivers: calm, a little see-through, so the shallow bed and the banks read. */
const WATER_MATERIAL = new THREE.MeshLambertMaterial({ color: color('shallowWater').clone().lerp(color('deepWater'), 0.5), transparent: true, opacity: 0.82, depthWrite: true });
WATER_MATERIAL.name = 'inland-water';

/** River water: a ribbon along each river at its level, a little wider than the channel. */
function riverMesh(t: PlaceTerrain): THREE.Mesh | null {
  const rivers = t.file.rivers ?? [];
  const pos: number[] = [], idx: number[] = [];
  for (const r of rivers) {
    const l = r.line, half = r.width / 2 + 1.2;
    const n = l.length / 2;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = l[2 * b]! - l[2 * a]!, dy = l[2 * b + 1]! - l[2 * a + 1]!, len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * half, oy = (dx / len) * half;
      const y = r.level[i]! + 0.02;
      const base = pos.length / 3;
      pos.push(l[2 * i]! + ox, y, l[2 * i + 1]! + oy, l[2 * i]! - ox, y, l[2 * i + 1]! - oy);
      if (i > 0) {
        // Upward winding (y up, z south) whichever way the river runs.
        const A = base - 2, B = base - 1, C = base, D = base + 1;
        const ax = pos[A * 3]!, az = pos[A * 3 + 2]!, bx = pos[B * 3]!, bz = pos[B * 3 + 2]!, cx = pos[C * 3]!, cz = pos[C * 3 + 2]!;
        if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) > 0) idx.push(A, B, C, B, D, C);
        else idx.push(A, C, B, B, C, D);
      }
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, WATER_MATERIAL);
  m.name = `rivers:${t.header.id}`;
  m.renderOrder = 1;
  return m;
}

/** Flat water at each lake's level: every lake of a place in one mesh (one draw call). */
function lakeMeshes(t: PlaceTerrain): THREE.Mesh[] {
  const pos: number[] = [];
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
    for (const [a, b, c] of tris) {
      const A = all[a!]!, B = all[b!]!, C = all[c!]!;
      // Upward winding (y up, z south).
      const up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
      for (const P of up ? [A, B, C] : [A, C, B]) pos.push(P.x, level, P.y);
    }
  });
  if (!pos.length) return [];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, WATER_MATERIAL);
  m.name = `lakes:${t.header.id}`;
  m.renderOrder = 1;
  return [m];
}
