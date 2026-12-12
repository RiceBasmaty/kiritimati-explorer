/**
 * Builds an island from baked real-world data (public/world/<id>.bin):
 * terrain (coarse mesh everywhere + a fine mesh over the walkable zone),
 * land-class colouring, instanced vegetation, coastline colliders, sheltered
 * lagoons and a dock marker. Place modules (e.g. au.ts) add hero content on
 * top through `decorate`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Batch } from '../kit/batch';
import { buoyGeometry } from '../kit/props';
import { buildTerrain, noise2D } from '../kit/terrain';
import { stylisedMaterial } from '../style/materials';
import { color, shade, TOKENS, PALETTE, type Token } from '../style/palette';
import { polygonCollider, circleCollider, type Collider } from '../world/colliders';
import { IslandData, LandClass } from '../world/worldData';
import { disposeObject } from './dispose';
import type { IslandBuildContext, IslandInstance, Region, SpawnPoint, Trigger } from './types';
import { instancePlants, scatterVegetation, type Plant } from './vegetation';

export interface Decoration {
  colliders?: Collider[];
  sheltered?: Region[];
  spawn?: SpawnPoint;
  triggers?: Trigger[];
  plants?: Plant[];
  update?: (dt: number, time: number) => void;
}

export interface RealIslandOptions {
  /** Add hero content to `root` (island-local coordinates). */
  decorate?: (data: IslandData, root: THREE.Group, ctx: IslandBuildContext) => Decoration | Promise<Decoration>;
  /** Vegetation budget and plant size. */
  vegetation?: { max: number; scale: number };
}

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

export function terrainColour(data: IslandData, seed: number) {
  return (x: number, z: number, h: number, slope: number, out: THREE.Color): THREE.Color => {
    const n = noise2D(x * 0.05, z * 0.05, seed);
    const cls = data.classAt(x, z);
    if (h < -0.15) return out.copy(cls === LandClass.REEF ? C.reef : C.seabed);
    if (h < 0.3) return out.copy(C.wetSand);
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
        if (data.header.flora !== 'temperate') return out.copy(C.grassL).lerp(C.urban, 0.3 + n * 0.15);
        return out.copy(C.urban).multiplyScalar(0.94 + n * 0.1);
      case LandClass.LAKE:
        return out.copy(C.lake);
      default:
        out.copy(C.grassL).lerp(C.grassD, Math.min(1, Math.max(0, (n - 0.3) * 1.5)));
        // Sandy fringe just above the waterline.
        if (h < 0.75) out.lerp(C.sand, 0.5);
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

export function buildTerrainFor(data: IslandData, seed: number): THREE.Group {
  const { coarse, fine } = data;
  const cStep = Math.max(4, coarse.cell * 2);
  const fStep = fine.cell * 2;
  const colorAt = terrainColour(data, seed);
  const group = new THREE.Group();
  group.name = 'terrain';

  // Fine rectangle snapped to the coarse lattice so both meshes share edges.
  const snap = (v: number, o: number, up: boolean): number => o + (up ? Math.ceil : Math.floor)((v - o) / cStep) * cStep;
  const fx0 = snap(fine.x0, coarse.x0, true);
  const fz0 = snap(fine.z0, coarse.z0, true);
  const fx1 = snap(fine.x0 + fine.w * fine.cell, coarse.x0, false);
  const fz1 = snap(fine.z0 + fine.h * fine.cell, coarse.z0, false);
  const hasFine = fx1 - fx0 >= cStep * 2 && fz1 - fz0 >= cStep * 2;
  const inFine = (x: number, z: number): boolean => hasFine && x > fx0 && x < fx1 && z > fz0 && z < fz1;
  const h = (x: number, z: number): number => data.height(x, z);

  group.add(
    buildTerrain({
      minX: coarse.x0,
      maxX: coarse.x0 + coarse.w * coarse.cell,
      minZ: coarse.z0,
      maxZ: coarse.z0 + coarse.h * coarse.cell,
      step: cStep,
      height: h,
      cullBelow: -11,
      chunkSize: 200,
      colorAt,
      seed,
      skip: inFine,
      name: 'terrain:coarse',
    }),
  );
  if (hasFine) {
    // On the shared border, fine midpoints follow the coarse edge exactly (no cracks).
    const eps = 1e-6;
    const ratio = Math.round(cStep / fStep);
    const border = (x: number, z: number): number => {
      const onX = Math.abs(x - fx0) < eps || Math.abs(x - fx1) < eps;
      const onZ = Math.abs(z - fz0) < eps || Math.abs(z - fz1) < eps;
      if (onX) {
        const k = (z - fz0) / cStep;
        const k0 = Math.floor(k + eps);
        if (Math.abs(k - k0) > eps) {
          const t = k - k0;
          return h(x, fz0 + k0 * cStep) * (1 - t) + h(x, fz0 + (k0 + 1) * cStep) * t;
        }
      }
      if (onZ) {
        const k = (x - fx0) / cStep;
        const k0 = Math.floor(k + eps);
        if (Math.abs(k - k0) > eps) {
          const t = k - k0;
          return h(fx0 + k0 * cStep, z) * (1 - t) + h(fx0 + (k0 + 1) * cStep, z) * t;
        }
      }
      return h(x, z);
    };
    void ratio;
    group.add(buildTerrain({ minX: fx0, maxX: fx1, minZ: fz0, maxZ: fz1, step: fStep, height: border, cullBelow: -11, chunkSize: 120, colorAt, seed, name: 'terrain:fine' }));
  }
  return group;
}

function dockMarker(data: IslandData, buoyToken: Token): { group: THREE.Group; buoy: THREE.Object3D; buoyPos: [number, number]; spawn: SpawnPoint | null; jettyEnd: [number, number] } | null {
  const dock = data.header.dock;
  if (!dock) return null;
  let [x, z] = dock;
  // Walk to the shoreline, then find the direction of deepest water nearby.
  let bestA = 0;
  let bestH = Infinity;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    let sum = 0;
    for (const r of [6, 12, 18]) sum += data.height(x + Math.cos(a) * r, z + Math.sin(a) * r);
    if (sum < bestH) {
      bestH = sum;
      bestA = a;
    }
  }
  const dx = Math.cos(bestA);
  const dz = Math.sin(bestA);
  // Start the jetty at the waterline.
  for (let i = 0; i < 40 && data.height(x, z) > 0.4; i++) {
    x += dx;
    z += dz;
  }
  for (let i = 0; i < 40 && data.height(x - dx, z - dz) < 0.4; i++) {
    x -= dx;
    z -= dz;
  }
  const len = 11;
  const group = new THREE.Group();
  group.name = 'dock';
  const b = new Batch();
  const yaw = Math.atan2(dx, dz);
  const deckY = 0.95;
  for (let i = 0; i <= 5; i++) {
    const t = (i / 5) * len;
    for (const side of [-1, 1]) {
      const px = x + dx * t + Math.cos(bestA + Math.PI / 2) * side * 0.95;
      const pz = z + dz * t + Math.sin(bestA + Math.PI / 2) * side * 0.95;
      b.add(new THREE.CylinderGeometry(0.14, 0.16, 3, 5), shade('timber', 0.6), [px, deckY - 1.4, pz]);
    }
  }
  const deck = new THREE.BoxGeometry(2.3, 0.22, len + 1);
  b.add(deck, shade('timber', 1.05, 'sand', 0.2), [x + (dx * len) / 2, deckY, z + (dz * len) / 2], [0, yaw, 0], 1, {
    faceColor: (_x, _y, cz, f) => (Math.floor((cz + 20) * 1.6) % 2 === 0 || f < 4 ? null : shade('timber', 0.9, 'sand', 0.15)),
  });
  group.add(b.build('dock'));
  // Buoy (40% of the Phase 1.5 size) beside the jetty head.
  const buoyPos: [number, number] = [x + dx * (len + 5) + Math.cos(bestA + Math.PI / 2) * 4, z + dz * (len + 5) + Math.sin(bestA + Math.PI / 2) * 4];
  const buoy = new THREE.Mesh(mergeGeometries(buoyGeometry(buoyToken))!, stylisedMaterial);
  buoy.scale.setScalar(0.4);
  buoy.castShadow = true;
  buoy.position.set(buoyPos[0], 0, buoyPos[1]);
  group.add(buoy);
  const sx = x + dx * (len + 16);
  const sz = z + dz * (len + 16);
  const heading = Math.atan2(dx, -dz);
  return { group, buoy, buoyPos, spawn: { x: sx, z: sz, heading }, jettyEnd: [x + dx * len, z + dz * len] };
}

function lagoonRegions(data: IslandData): Region[] {
  const g = data.coarse;
  let n = 0;
  let sx = 0;
  let sz = 0;
  for (let j = 0; j < g.h; j++)
    for (let i = 0; i < g.w; i++)
      if (g.classes[j * g.w + i] === LandClass.LAGOON) {
        n++;
        sx += g.x0 + (i + 0.5) * g.cell;
        sz += g.z0 + (j + 0.5) * g.cell;
      }
  if (n < 40) return [];
  return [{ x: sx / n, z: sz / n, radius: Math.sqrt((n * g.cell * g.cell) / Math.PI) }];
}

export async function buildRealIsland(ctx: IslandBuildContext, data: IslandData, opts: RealIslandOptions = {}): Promise<IslandInstance> {
  const { place, originX, originZ, heightAt } = ctx;
  const seed = [...place.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const root = new THREE.Group();
  root.name = `island:${place.id}`;
  root.position.set(originX, 0, originZ);
  root.add(buildTerrainFor(data, seed % 97));

  const decoration = (await opts.decorate?.(data, root, ctx)) ?? {};
  const veg = opts.vegetation ?? { max: 7000, scale: 1 };
  // Full-detail plants only around the port; the rest use the low-poly variants.
  const nearRadius = Math.min(140, Math.max(60, data.projection.p.r0 * data.projection.p.scale));
  const plants = scatterVegetation(data, data.header.flora, { seed, max: veg.max, scale: veg.scale, nearRadius });
  root.add(instancePlants(plants.concat(decoration.plants ?? [])));

  const dock = dockMarker(data, nearestToken(place.stamp.color));
  if (dock) root.add(dock.group);

  const colliders: Collider[] = [];
  for (const ring of data.rings('coast')) if (ring.length >= 3) colliders.push(polygonCollider(ring, originX, originZ));
  if (dock) colliders.push(circleCollider(originX + dock.buoyPos[0], originZ + dock.buoyPos[1], 0.6));
  colliders.push(...(decoration.colliders ?? []));

  const sheltered = lagoonRegions(data).map((r) => ({ x: r.x + originX, z: r.z + originZ, radius: r.radius }));
  sheltered.push(...(decoration.sheltered ?? []));
  const spawn = decoration.spawn ?? (dock?.spawn ? { ...dock.spawn, x: dock.spawn.x + originX, z: dock.spawn.z + originZ } : undefined);

  return {
    group: root,
    colliders,
    sheltered,
    ...(spawn ? { spawn } : {}),
    ...(decoration.triggers ? { triggers: decoration.triggers } : {}),
    update(dt, time) {
      if (dock) {
        dock.buoy.position.y = heightAt(originX + dock.buoyPos[0], originZ + dock.buoyPos[1]) * 0.9 - 0.08;
        dock.buoy.rotation.z = Math.sin(time * 1.3) * 0.06;
        dock.buoy.rotation.x = Math.sin(time * 1.1 + 1) * 0.05;
      }
      decoration.update?.(dt, time);
    },
    dispose: () => disposeObject(root),
  };
}

/** Default module behaviour for places with baked data and no custom module. */
export async function buildFromBakedData(ctx: IslandBuildContext): Promise<IslandInstance> {
  const data = await IslandData.load(ctx.place.id);
  return buildRealIsland(ctx, data);
}
