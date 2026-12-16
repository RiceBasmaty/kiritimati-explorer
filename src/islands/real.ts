/**
 * A place from the baked tile pyramid (public/world/<id>/), streamed around the player:
 *
 *   overview  whole zone, 64/128 m, always resident while the place is loaded (LOD 2)
 *   L1        2 048 m tiles at 16 m within ~4.5 km, with vegetation and buildings near (LOD 1)
 *   L0        512 m tiles at 4 m inside the walkable zone, within ~1 km (LOD 0)
 *
 * A coarser chunk is hidden while every finer chunk covering it is shown; skirts
 * hide the seams. Everything is in island-local metres under a root placed at the
 * place's world position. Place modules (e.g. au.ts) add hero content on top
 * through `decorate`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { buoyGeometry } from '../kit/props';
import { noise2D } from '../kit/terrain';
import { buildGridMeshes, type ColourFn } from '../kit/tileMesh';
import { stylisedMaterial } from '../style/materials';
import { color, shade, TOKENS, PALETTE, type Token } from '../style/palette';
import { polygonCollider, circleCollider, ColliderGrid, type Collider } from '../world/colliders';
import { type BuildingRecord, type Level, PlaceData, type TileData } from '../world/placeData';
import { LandClass, type Flora } from '../world/worldData';
import { buildCity } from './buildings';
import { disposeObject } from './dispose';
import { buildRoads, RoadIndex } from './roads';
import type { IslandBuildContext, IslandInstance, Jetty, Region, SpawnPoint, Trigger } from './types';
import { instancePlants, scatterTile, type Plant } from './vegetation';

export interface Decoration {
  colliders?: Collider[];
  sheltered?: Region[];
  spawn?: SpawnPoint;
  triggers?: Trigger[];
  /** Extra plants (island-local), e.g. OSM street trees near landmarks. */
  plants?: Plant[];
  update?: (dt: number, time: number) => void;
}

export interface RealIslandOptions {
  /** Add hero content to `root` (island-local metres). Tiles near the anchor are loaded before it runs. */
  decorate?: (data: PlaceData, root: THREE.Group, ctx: IslandBuildContext) => Decoration | Promise<Decoration>;
  /** Buildings within this distance of the anchor are excluded (hero sites drawn by the module). */
  cityExclude?: Array<{ x: number; z: number; r: number }>;
  /** Draws the buildings of detail tiles instead of the generic extruded city (a region's building kit). */
  city?: CityProvider;
}

/** Receives the building footprints of each tile that has detail, and is told when the tile drops it. */
export interface CityProvider {
  readonly group: THREE.Object3D;
  add(key: string, recs: readonly BuildingRecord[]): void;
  remove(key: string): void;
  dispose(): void;
}

/** Streaming radii (metres from the player to a tile's square). */
export const STREAM = {
  L1: 4500,
  L0: 1100,
  /** Vegetation and buildings are built for L1 tiles this close. */
  detail: 1800,
  /** Plants per L1 tile (2 km): thins dense forest evenly. */
  plantsPerTile: 5000,
  /** Tiles are dropped beyond radius × this. */
  hysteresis: 1.3,
  /** Concurrent tile fetches per place. */
  parallel: 3,
};

const C = {
  wetSand: shade('sand', 0.82, 'shallowWater', 0.15),
  seabed: shade('sand', 0.72, 'shallowWater', 0.3),
  reef: shade('sand', 0.95, 'roofRed', 0.12),
  sand: color('sand'),
  grassL: color('foliageLight'),
  grassD: color('foliageDark'),
  forest: shade('foliageDark', 0.92),
  scrub: shade('foliageLight', 0.8, 'sand', 0.3),
  park: shade('foliageLight', 1.05),
  urban: shade('whitewash', 0.82, 'rock', 0.4),
  rock: color('rock'),
  lake: shade('glass', 0.9, 'shallowWater', 0.3),
};

/** Rule-based terrain colour from land class, height and slope (metres). */
export function terrainColour(flora: Flora, seed: number): ColourFn {
  return (x, z, h, slope, cls, out) => {
    const n = noise2D(x * 0.02, z * 0.02, seed);
    if (h < -0.15) return out.copy(cls === LandClass.REEF ? C.reef : C.seabed);
    if (h < 0.35) return out.copy(C.wetSand);
    if (slope > 1.0 || cls === LandClass.ROCK) return out.copy(C.rock).multiplyScalar(0.88 + n * 0.2);
    switch (cls) {
      case LandClass.SAND:
        return out.copy(C.sand).multiplyScalar(0.95 + n * 0.08);
      case LandClass.FOREST:
        return out.copy(C.forest).lerp(C.grassD, n * 0.5);
      case LandClass.SCRUB:
        return out.copy(C.scrub).lerp(C.grassD, n * 0.4);
      case LandClass.PARK:
        return out.copy(C.park).lerp(C.grassL, n * 0.3);
      case LandClass.URBAN:
        // Outside Sydney "built-up" is scattered houses among pasture: tint mostly green.
        if (flora !== 'temperate') return out.copy(C.grassL).lerp(C.urban, 0.3 + n * 0.15);
        return out.copy(C.urban).multiplyScalar(0.94 + n * 0.1);
      case LandClass.LAKE:
        return out.copy(C.lake);
      default:
        out.copy(C.grassL).lerp(C.grassD, Math.min(1, Math.max(0, (n - 0.3) * 1.5)));
        if (h < 1.6) out.lerp(C.sand, 0.5);
        return out;
    }
  };
}

/** Nearest palette token to a CSS hex colour (stamp colours → buoy paint). */
export function nearestToken(hex: string): Token {
  const v = parseInt(hex.replace('#', ''), 16);
  const rgb: [number, number, number] = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  let best: Token = 'roofRed';
  let bestD = Infinity;
  for (const t of TOKENS) {
    const p = PALETTE[t];
    const d = (((p >> 16) & 255) - rgb[0]) ** 2 + (((p >> 8) & 255) - rgb[1]) ** 2 + ((p & 255) - rgb[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

interface Built {
  tile: TileData;
  /** Chunk meshes keyed by the finer level's tile index ("i_j"), so finer tiles can hide them. */
  chunks: Map<string, THREE.Mesh>;
  group: THREE.Group;
  detail: THREE.Group | null;
}

const key = (i: number, j: number): string => `${i}_${j}`;

/** Streams one place's tiles around the player. */
export class TileStreamer {
  readonly group = new THREE.Group();
  private readonly overview = new Map<string, THREE.Mesh>();
  private readonly built: Record<Level, Map<string, Built>> = { L0: new Map(), L1: new Map() };
  private readonly loading = new Set<string>();
  private readonly colour: ColourFn;
  private disposed = false;
  /** Set when the visible set changed (seabed map, culler). */
  dirty = false;
  cityExclude: Array<{ x: number; z: number; r: number }> = [];
  extraPlants: Plant[] = [];
  city: CityProvider | null = null;
  /** Roads of the loaded L1 tiles, to keep plants off them. */
  readonly roads = new RoadIndex();
  /** Building footprints of tiles with detail, in world metres (cars drive around them). */
  readonly obstacles = new ColliderGrid(48);
  /** World position of the island-local origin (for `obstacles`). */
  worldOffset = { x: 0, z: 0 };

  constructor(
    readonly data: PlaceData,
    private readonly seed: number,
    private readonly near: { x: number; z: number; r: number },
  ) {
    this.group.name = `tiles:${data.id}`;
    this.colour = terrainColour(data.flora, seed % 97);
    const l1 = data.levelInfo('L1');
    const ov = data.overview;
    // Overview chunks aligned with the L1 lattice (the bake snaps the overview origin to it).
    const per = Math.round(l1.size / ov.cell);
    const meshes = buildGridMeshes(ov, { step: 1, chunkNodes: per, colour: this.colour, name: 'overview', skirt: 6 });
    const bi = Math.round(ov.x0 / l1.size);
    const bj = Math.round(ov.z0 / l1.size);
    for (const [k, m] of meshes) {
      const [ci, cj] = k.split(',').map(Number) as [number, number];
      this.overview.set(key(bi + ci, bj + cj), m);
      this.group.add(m);
    }
  }

  /** Load what is near (island-local x/z), drop what is far, and fix visibility. */
  update(x: number, z: number): void {
    if (this.disposed) return;
    for (const level of ['L1', 'L0'] as const) {
      const R = STREAM[level];
      const want = this.data.tilesNear(level, x, z, R);
      want.sort((a, b) => this.dist(level, a, x, z) - this.dist(level, b, x, z));
      for (const [i, j] of want) {
        const k = `${level}:${key(i, j)}`;
        if (this.built[level].has(key(i, j)) || this.loading.has(k) || this.loading.size >= STREAM.parallel) continue;
        this.loading.add(k);
        void this.data
          .loadTile(level, i, j)
          .then((t) => {
            if (!this.disposed) this.build(level, t);
          })
          .catch((e: unknown) => console.warn(`[tiles] ${this.data.id} ${level} ${i},${j}`, e))
          .finally(() => this.loading.delete(k));
      }
      for (const [k, b] of this.built[level]) {
        if (this.dist(level, [b.tile.i, b.tile.j], x, z) > R * STREAM.hysteresis) this.drop(level, k);
      }
    }
    // Vegetation and buildings only for the closest L1 tiles.
    for (const b of this.built.L1.values()) {
      const d = this.dist('L1', [b.tile.i, b.tile.j], x, z);
      if (d < STREAM.detail && !b.detail) this.buildDetail(b);
      else if (d > STREAM.detail * STREAM.hysteresis && b.detail) {
        b.group.remove(b.detail);
        disposeObject(b.detail);
        b.detail = null;
        this.city?.remove(key(b.tile.i, b.tile.j));
        this.obstacles.remove(key(b.tile.i, b.tile.j));
        this.dirty = true;
      }
    }
  }

  /** Load every tile of a level within `radius` now (start-up, hero modules). */
  async preload(level: Level, x: number, z: number, radius: number): Promise<void> {
    const tiles = await Promise.all(this.data.tilesNear(level, x, z, radius).map(([i, j]) => this.data.loadTile(level, i, j)));
    for (const t of tiles) if (!this.built[level].has(key(t.i, t.j))) this.build(level, t);
  }

  private dist(level: Level, [i, j]: [number, number] | readonly [number, number], x: number, z: number): number {
    const s = this.data.levelInfo(level).size;
    const dx = Math.max(i * s - x, 0, x - (i + 1) * s);
    const dz = Math.max(j * s - z, 0, z - (j + 1) * s);
    return Math.hypot(dx, dz);
  }

  private build(level: Level, tile: TileData): void {
    const k = key(tile.i, tile.j);
    if (this.built[level].has(k)) return;
    const group = new THREE.Group();
    group.name = `${level}:${k}`;
    const chunks = new Map<string, THREE.Mesh>();
    if (level === 'L1') {
      // 4 × 4 chunks of 512 m, keyed by the L0 tile they cover.
      const meshes = buildGridMeshes(tile.grid, { step: 1, chunkNodes: 32, colour: this.colour, name: 'L1' });
      for (const [ck, m] of meshes) {
        const [ci, cj] = ck.split(',').map(Number) as [number, number];
        chunks.set(key(tile.i * 4 + ci, tile.j * 4 + cj), m);
        group.add(m);
      }
      // Roads on every loaded L1 tile: cheap, and they read from far away.
      const recs = tile.roads();
      if (recs.length) {
        this.roads.add(k, recs);
        const inTile = (x: number, z: number): boolean =>
          x >= tile.i * tile.size && x < (tile.i + 1) * tile.size && z >= tile.j * tile.size && z < (tile.j + 1) * tile.size;
        const roads = buildRoads(recs, (x, z) => (inTile(x, z) ? tile.grid.height(x, z) : this.data.height(x, z)));
        if (roads) group.add(roads);
      }
    } else {
      const meshes = buildGridMeshes(tile.grid, { step: 1, chunkNodes: 64, colour: this.colour, name: 'L0', skirt: 2 });
      for (const m of meshes.values()) group.add(m);
    }
    this.group.add(group);
    this.built[level].set(k, { tile, chunks, group, detail: null });
    this.refreshVisibility();
  }

  private buildDetail(b: Built): void {
    const t = b.tile;
    const detail = new THREE.Group();
    detail.name = 'detail';
    const height = (x: number, z: number): number => this.data.height(x, z);
    const plants = scatterTile(t.grid, this.data.flora, { seed: this.seed * 7919 + t.i * 131 + t.j, max: STREAM.plantsPerTile, near: this.near, height });
    const [x0, z0] = [t.i * t.size, t.j * t.size];
    for (const p of this.extraPlants) if (p.x >= x0 && p.x < x0 + t.size && p.z >= z0 && p.z < z0 + t.size) plants.push(p);
    // Scattered plants keep off the road and its footpath; mapped street trees only off the carriageway.
    const scattered = plants.filter((p) => !this.roads.onRoad(p.x, p.z, 3));
    for (const p of mappedTrees(t, this.data.flora, height, this.seed)) if (!this.roads.onRoad(p.x, p.z, 0.5)) scattered.push(p);
    if (scattered.length) detail.add(instancePlants(scattered, true, 1024));
    const recs = t.buildings();
    if (recs.length) {
      if (this.city) this.city.add(key(t.i, t.j), recs);
      else detail.add(buildCity(recs, { height, exclude: this.cityExclude }).group);
      const { x: ox, z: oz } = this.worldOffset;
      this.obstacles.add(key(t.i, t.j), recs.filter((r) => r.points.length >= 3).map((r) => polygonCollider(r.points, ox, oz)));
    }
    b.detail = detail;
    b.group.add(detail);
    this.dirty = true;
  }

  private drop(level: Level, k: string): void {
    const b = this.built[level].get(k);
    if (!b) return;
    this.built[level].delete(k);
    if (level === 'L1' && b.detail) this.city?.remove(k);
    if (level === 'L1') {
      this.roads.remove(k);
      this.obstacles.remove(k);
    }
    this.group.remove(b.group);
    disposeObject(b.group);
    this.data.dropTile(level, b.tile.i, b.tile.j);
    this.refreshVisibility();
  }

  private refreshVisibility(): void {
    for (const [k, m] of this.overview) m.visible = !this.built.L1.has(k);
    for (const b of this.built.L1.values()) for (const [k, m] of b.chunks) m.visible = !this.built.L0.has(k);
    this.dirty = true;
  }

  /** Counts for the debug panel and the performance report. */
  stats(): { L0: number; L1: number; detail: number; bytes: number } {
    let detail = 0;
    for (const b of this.built.L1.values()) if (b.detail) detail++;
    return { L0: this.built.L0.size, L1: this.built.L1.size, detail, bytes: this.data.bytes };
  }

  dispose(): void {
    this.disposed = true;
    this.city?.dispose();
    disposeObject(this.group);
  }
}

function dockMarker(data: PlaceData, buoyToken: Token): { group: THREE.Group; buoy: THREE.Object3D; buoyPos: [number, number]; spawn: SpawnPoint | null; jetty: Jetty } | null {
  const dock = data.header.dock;
  if (!dock) return null;
  let [x, z] = dock;
  // The dock coordinate may sit a little inland: head for the nearest water (in 48 directions, up to 1 km),
  // preferring the deeper side on ties, then walk to the shoreline.
  let bestA = 0;
  let bestD = Infinity;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    for (let r = 0; r <= 1000 && r < bestD + 1; r += 4) {
      if (data.height(x + Math.cos(a) * r, z + Math.sin(a) * r) >= 0) continue;
      const deeper = data.height(x + Math.cos(a) * (r + 40), z + Math.sin(a) * (r + 40)) < data.height(x + Math.cos(bestA) * (bestD + 40), z + Math.sin(bestA) * (bestD + 40));
      if (r < bestD || (r === bestD && deeper)) {
        bestD = r;
        bestA = a;
      }
      break;
    }
  }
  const dx = Math.cos(bestA);
  const dz = Math.sin(bestA);
  for (let i = 0; i < 1000 && data.height(x, z) > 0.4; i++) {
    x += dx;
    z += dz;
  }
  for (let i = 0; i < 200 && data.height(x - dx, z - dz) < 0.4; i++) {
    x -= dx;
    z -= dz;
  }
  const len = 24;
  const group = new THREE.Group();
  group.name = 'dock';
  const b = new Batch();
  const yaw = Math.atan2(dx, dz);
  const deckY = 1.1;
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * len;
    for (const side of [-1, 1]) {
      const px = x + dx * t + Math.cos(bestA + Math.PI / 2) * side * 1.3;
      const pz = z + dz * t + Math.sin(bestA + Math.PI / 2) * side * 1.3;
      b.add(new THREE.CylinderGeometry(0.14, 0.16, 3.4, 5), shade('timber', 0.6), [px, deckY - 1.6, pz]);
    }
  }
  const deck = new THREE.BoxGeometry(3, 0.25, len + 1);
  b.add(deck, shade('timber', 1.05, 'sand', 0.2), [x + (dx * len) / 2, deckY, z + (dz * len) / 2], [0, yaw, 0], 1, {
    faceColor: (_x, _y, cz, f) => (Math.floor((cz + 20) * 1.6) % 2 === 0 || f < 4 ? null : shade('timber', 0.9, 'sand', 0.15)),
  });
  group.add(b.build('dock'));
  const buoyPos: [number, number] = [x + dx * (len + 8) + Math.cos(bestA + Math.PI / 2) * 6, z + dz * (len + 8) + Math.sin(bestA + Math.PI / 2) * 6];
  const buoy = new THREE.Mesh(mergeGeometries(buoyGeometry(buoyToken))!, stylisedMaterial);
  buoy.scale.setScalar(0.5);
  buoy.castShadow = true;
  buoy.position.set(buoyPos[0], 0, buoyPos[1]);
  group.add(buoy);
  const heading = Math.atan2(dx, -dz);
  return { group, buoy, buoyPos, spawn: { x: x + dx * (len + 30), z: z + dz * (len + 30), heading }, jetty: { x, z, dx, dz, len, deckY } };
}

/** Lagoons from the overview classes: one sheltered circle per place (swell damping). */
function lagoonRegions(data: PlaceData): Region[] {
  const g = data.overview;
  let n = 0, sx = 0, sz = 0;
  for (let j = 0; j < g.h; j++)
    for (let i = 0; i < g.w; i++)
      if (g.classes[j * g.w + i] === LandClass.LAGOON) {
        n++;
        sx += g.x0 + i * g.cell;
        sz += g.z0 + j * g.cell;
      }
  if (n < 40) return [];
  return [{ x: sx / n, z: sz / n, radius: Math.sqrt((n * g.cell * g.cell) / Math.PI) }];
}

/** OSM-mapped trees of a tile (parks, streets), at real size. */
function mappedTrees(t: TileData, flora: Flora, height: (x: number, z: number) => number, seed: number): Plant[] {
  const rng = seededRandom(seed ^ (t.i * 7349 + t.j * 92821));
  const out: Plant[] = [];
  for (const [x, z] of t.trees()) {
    const y = height(x, z);
    if (y < 0.3) continue;
    const r = rng();
    const species: Plant['species'] =
      flora === 'temperate' ? (r < 0.45 ? 'broadleaf' : 'roundTree') : flora === 'norfolk' ? (r < 0.5 ? 'pine' : 'broadleaf') : r < 0.7 ? 'palm' : 'broadleaf';
    out.push({ species, x, y: y - 0.1, z, scale: 0.8 + rng() * 0.4, rot: rng() * Math.PI * 2 });
  }
  return out;
}

export async function buildRealIsland(ctx: IslandBuildContext, data: PlaceData, opts: RealIslandOptions = {}): Promise<IslandInstance> {
  const { place, originX, originZ, heightAt } = ctx;
  const seed = [...place.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const root = new THREE.Group();
  root.name = `island:${place.id}`;
  root.position.set(originX, 0, originZ);
  const dockXZ = data.header.dock ?? [0, 0];
  const streamer = new TileStreamer(data, seed, { x: dockXZ[0], z: dockXZ[1], r: 1500 });
  streamer.worldOffset = { x: originX, z: originZ };
  streamer.cityExclude = opts.cityExclude ?? [];
  if (opts.city) {
    streamer.city = opts.city;
    streamer.group.add(opts.city.group);
  }
  root.add(streamer.group);
  // The port's tiles first, so the dock, spawn and hero modules see fine heights.
  await Promise.all([streamer.preload('L1', dockXZ[0], dockXZ[1], 1200), streamer.preload('L0', dockXZ[0], dockXZ[1], 600)]);

  const decoration = (await opts.decorate?.(data, root, ctx)) ?? {};
  streamer.extraPlants = decoration.plants ?? [];
  const dock = dockMarker(data, nearestToken(place.stamp.color));
  if (dock) root.add(dock.group);

  const colliders: Collider[] = [];
  for (const ring of data.rings('coast')) if (ring.length >= 3) colliders.push(polygonCollider(ring, originX, originZ));
  if (dock) colliders.push(circleCollider(originX + dock.buoyPos[0], originZ + dock.buoyPos[1], 0.8));
  colliders.push(...(decoration.colliders ?? []));
  // Landmarks on land block cars too.
  streamer.obstacles.add('landmarks', [...(decoration.colliders ?? [])]);

  const sheltered = lagoonRegions(data).map((r) => ({ x: r.x + originX, z: r.z + originZ, radius: r.radius }));
  sheltered.push(...(decoration.sheltered ?? []));
  const spawn = decoration.spawn ?? (dock?.spawn ? { ...dock.spawn, x: dock.spawn.x + originX, z: dock.spawn.z + originZ } : undefined);

  return {
    group: root,
    colliders,
    sheltered,
    streamer,
    groundAt: (x, z) => data.height(x - originX, z - originZ),
    obstaclesNear: (x, z, r, out) => streamer.obstacles.query(x, z, r, out),
    onRoad: (x, z) => streamer.roads.onRoad(x - originX, z - originZ, 1),
    roadDirection: (x, z) => streamer.roads.direction(x - originX, z - originZ),
    ...(dock ? { jetty: { ...dock.jetty, x: dock.jetty.x + originX, z: dock.jetty.z + originZ } } : {}),
    ...(spawn ? { spawn } : {}),
    ...(decoration.triggers ? { triggers: decoration.triggers } : {}),
    update(dt, time, fx, fz) {
      if (fx !== undefined && fz !== undefined) streamer.update(fx - originX, fz - originZ);
      if (dock) {
        dock.buoy.position.y = heightAt(originX + dock.buoyPos[0], originZ + dock.buoyPos[1]) * 0.9 - 0.1;
        dock.buoy.rotation.z = Math.sin(time * 1.3) * 0.06;
        dock.buoy.rotation.x = Math.sin(time * 1.1 + 1) * 0.05;
      }
      decoration.update?.(dt, time);
    },
    dispose: () => {
      streamer.dispose();
      disposeObject(root);
    },
  };
}

/** Default module behaviour for places with baked data and no custom module. */
export async function buildFromBakedData(ctx: IslandBuildContext): Promise<IslandInstance> {
  return buildRealIsland(ctx, await PlaceData.load(ctx.place.id));
}
