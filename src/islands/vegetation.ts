/**
 * Instanced vegetation for baked islands. Each species is a hand-shaped
 * prototype (built once with the same props kit as everything else), drawn
 * as InstancedMesh per spatial chunk so frustum culling still works.
 * Placement follows the baked land classes (forest, park, scrub, beach…), so
 * vegetation density comes from real land cover and OSM data.
 */
import * as THREE from 'three';
import { seededRandom } from '../core/math';

type Rng = () => number;
import { Batch } from '../kit/batch';
import { addPalm, addTree } from '../kit/props';
import { shade, type Token } from '../style/palette';
import { LandClass, type Flora } from '../world/worldData';
import type { NodeGrid } from '../world/placeData';
import { SCALE } from '../core/scale';

export type Species = 'palm' | 'palmLow' | 'broadleaf' | 'roundTree' | 'pine' | 'bush';

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

const prototypes = new Map<Species, Part[]>();

function fromBatch(fill: (b: Batch, rng: Rng) => void): Part[] {
  const b = new Batch(1000);
  fill(b, seededRandom(11));
  const group = b.build('prototype');
  const parts: Part[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) parts.push({ geometry: o.geometry as THREE.BufferGeometry, material: o.material as THREE.Material });
  });
  return parts;
}

/** Low-poly palm for distant groves and atoll interiors: 4-sided trunk and 6 flat fronds. */
function addLowPalm(b: Batch): void {
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 7, 4, 1);
  trunk.translate(0.4, 3.5, 0);
  trunk.rotateZ(-0.06);
  b.add(trunk, 'timber', [0, 0, 0], [0, 0, 0], 1, { sway: (t) => t * t * 0.3, swayFrequency: 1.3 });
  for (let i = 0; i < 6; i++) {
    const g = new THREE.BufferGeometry();
    const len = 3.2;
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.45, 0, 0, 0.45, len, -1.3, 0], 3));
    b.add(g, i % 2 ? 'foliageLight' : shade('foliageLight', 0.85, 'foliageDark', 0.3), [0.15, 7, 0], [0, (i / 6) * Math.PI * 2, 0], 1, {
      doubleSide: true,
      sway: (_t, x) => 0.3 + (x / len) * 0.8,
      swayFrequency: 1.3,
    });
  }
}

/** Rounded canopy tree for forest interiors and far suburbs: ~30 triangles. */
function addRoundTree(b: Batch, token: Token | THREE.Color): void {
  b.add(new THREE.CylinderGeometry(0.18, 0.26, 2.4, 4), shade('timber', 0.7), [0, 1.2, 0], [0, 0, 0], 1, { ao: 0.8 });
  b.add(new THREE.IcosahedronGeometry(1.9, 0), token, [0, 3.6, 0], [0.4, 0.7, 0], [1, 0.85, 1], { sway: () => 0.08, swayFrequency: 0.8, jitter: 0.08 });
}

/** Norfolk Island pine: tall straight trunk, flat horizontal tiers. */
function addPine(b: Batch): void {
  b.add(new THREE.CylinderGeometry(0.14, 0.3, 11, 5), shade('timber', 0.65), [0, 5.5, 0], [0, 0, 0], 1, { ao: 1 });
  for (let i = 0; i < 6; i++) {
    const r = 2.3 - i * 0.32;
    const y = 3.2 + i * 1.45;
    b.add(new THREE.ConeGeometry(r, 0.9, 6), i % 2 ? 'foliageDark' : shade('foliageDark', 1.15, 'foliageLight', 0.25), [0, y, 0], [0, i * 0.5, 0], 1, {
      sway: () => 0.05 + i * 0.02,
      swayFrequency: 0.9,
      jitter: 0.05,
    });
  }
}

function addBush(b: Batch): void {
  b.add(new THREE.IcosahedronGeometry(1, 0), shade('foliageDark', 1.2, 'foliageLight', 0.3), [0, 0.5, 0], [0.3, 0.2, 0], [1.3, 0.7, 1.1], { jitter: 0.08, sway: () => 0.05, swayFrequency: 1 });
}

export function prototype(species: Species): Part[] {
  let p = prototypes.get(species);
  if (!p) {
    p = fromBatch((b, rng) => {
      if (species === 'palm') addPalm(b, 0, 0, 0, rng, 1);
      else if (species === 'palmLow') addLowPalm(b);
      else if (species === 'broadleaf') addTree(b, 0, 0, 0, rng, 1);
      else if (species === 'roundTree') addRoundTree(b, 'foliageDark');
      else if (species === 'pine') addPine(b);
      else addBush(b);
    });
    prototypes.set(species, p);
  }
  return p;
}

export interface Plant {
  species: Species;
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
}

const CHUNK = 512;

/** Build chunked InstancedMeshes for a list of plants (island-local coordinates). */
export function instancePlants(plants: readonly Plant[], castShadow = true, chunk = CHUNK): THREE.Group {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const buckets = new Map<string, Plant[]>();
  for (const p of plants) {
    const key = `${p.species}:${Math.floor(p.x / chunk)},${Math.floor(p.z / chunk)}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(p);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  for (const [key, list] of buckets) {
    const species = key.split(':')[0] as Species;
    for (const part of prototype(species)) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, p.rot);
        mesh.setMatrixAt(i, m.compose(pos.set(p.x, p.y, p.z), q, scl.setScalar(p.scale)));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.name = `veg:${key}`;
      mesh.userData['sharedGeometry'] = true;
      // Small plants vanish into the fog first (see DetailCuller).
      mesh.userData['cullDistance'] = species === 'bush' ? 700 : species === 'palm' ? 900 : 1600;
      group.add(mesh);
    }
  }
  return group;
}

interface Density {
  /** Plants per 100 m² for a land class (before the per-tile budget). */
  [cls: number]: number;
}

/**
 * Plant sizes at 1:1: prototypes are authored in metres, so these scales bring
 * them to real heights (coconut palm 10–20 m, Norfolk pine 25–50 m; scale.ts).
 */
export const SPECIES_SCALE: Record<Species, number> = {
  palm: SCALE.coconutPalm.min / 6.5,
  palmLow: SCALE.coconutPalm.min / 7,
  broadleaf: 1.5,
  roundTree: 1.6,
  pine: SCALE.norfolkPine.min / 11,
  bush: 1.1,
};

const FLORA: Record<Flora, { density: Density; pick: (cls: number, nearCoast: boolean, near: boolean, rng: Rng) => Species }> = {
  tropical: {
    density: { [LandClass.FOREST]: 1.2, [LandClass.SCRUB]: 0.4, [LandClass.GRASS]: 0.12, [LandClass.PARK]: 0.35, [LandClass.SAND]: 0.5, [LandClass.URBAN]: 0.1 },
    pick: (cls, coast, near, rng) =>
      coast || cls === LandClass.SAND ? (near ? 'palm' : 'palmLow') : cls === LandClass.SCRUB ? (rng() < 0.6 ? 'bush' : 'roundTree') : rng() < 0.25 ? 'palmLow' : 'roundTree',
  },
  atoll: {
    density: { [LandClass.FOREST]: 2.5, [LandClass.SCRUB]: 2, [LandClass.GRASS]: 2, [LandClass.PARK]: 1.2, [LandClass.SAND]: 1.6, [LandClass.URBAN]: 0.5 },
    pick: (_c, _coast, near, rng) => (near ? 'palm' : rng() < 0.85 ? 'palmLow' : 'bush'),
  },
  temperate: {
    density: { [LandClass.FOREST]: 1.0, [LandClass.SCRUB]: 0.4, [LandClass.GRASS]: 0.12, [LandClass.PARK]: 0.5, [LandClass.SAND]: 0, [LandClass.URBAN]: 0.08 },
    pick: (cls, _coast, near, rng) => (cls === LandClass.SCRUB ? 'bush' : near && rng() < 0.6 ? 'broadleaf' : 'roundTree'),
  },
  norfolk: {
    density: { [LandClass.FOREST]: 1.4, [LandClass.SCRUB]: 0.4, [LandClass.GRASS]: 0.25, [LandClass.PARK]: 0.4, [LandClass.SAND]: 0.01, [LandClass.URBAN]: 0.2 },
    pick: (cls, _coast, _near, rng) => (cls === LandClass.SCRUB ? 'bush' : rng() < 0.7 ? 'pine' : 'roundTree'),
  },
};

export interface ScatterOptions {
  seed: number;
  /** Most plants this tile may hold (the density is thinned evenly beyond it). */
  max: number;
  /** Full-detail plants only near this island-local point. */
  near: { x: number; z: number; r: number };
  height: (x: number, z: number) => number;
}

/** Scatter plants over one tile from its land classes (island-local metres). Deterministic per tile. */
export function scatterTile(grid: NodeGrid, flora: Flora, o: ScatterOptions): Plant[] {
  const rng = seededRandom(o.seed);
  const { density, pick } = FLORA[flora];
  const cell = grid.cell;
  const area = cell * cell;
  let expectedTotal = 0;
  for (let k = 0; k < grid.classes.length; k++) expectedTotal += ((density[grid.classes[k]!] ?? 0) * area) / 100;
  const thin = Math.min(1, o.max / Math.max(1, expectedTotal));
  const out: Plant[] = [];
  for (let j = 0; j < grid.h - 1; j++) {
    for (let i = 0; i < grid.w - 1; i++) {
      const d = density[grid.classes[j * grid.w + i]!] ?? 0;
      if (!d) continue;
      const expected = ((d * area) / 100) * thin;
      let n = Math.floor(expected) + (rng() < expected % 1 ? 1 : 0);
      while (n-- > 0) {
        const px = grid.x0 + (i + rng()) * cell;
        const pz = grid.z0 + (j + rng()) * cell;
        let h = o.height(px, pz);
        const pcls = grid.classAt(px, pz);
        if (flora === 'atoll') {
          if (pcls < LandClass.SAND || pcls > LandClass.PARK) continue;
          h = Math.max(h, 0.8);
        } else {
          if (h < 0.8) continue;
          const slope = Math.abs(o.height(px + 2, pz) - h) + Math.abs(o.height(px, pz + 2) - h);
          if (slope > 2.6) continue;
        }
        const coast = o.height(px + 12, pz) < 0.2 || o.height(px - 12, pz) < 0.2 || o.height(px, pz + 12) < 0.2 || o.height(px, pz - 12) < 0.2;
        const near = Math.hypot(px - o.near.x, pz - o.near.z) < o.near.r;
        const species = pick(pcls, coast, near, rng);
        out.push({ species, x: px, y: h - 0.2, z: pz, scale: SPECIES_SCALE[species] * (0.8 + rng() * 0.45), rot: rng() * Math.PI * 2 });
      }
    }
  }
  // The full palm is ~17× the low one: only the closest few hundred get it.
  const full = out.filter((p) => p.species === 'palm').sort((a, b) => Math.hypot(a.x - o.near.x, a.z - o.near.z) - Math.hypot(b.x - o.near.x, b.z - o.near.z));
  for (const p of full.slice(MAX_FULL_PALMS)) p.species = 'palmLow';
  return out;
}

const MAX_FULL_PALMS = 300;
