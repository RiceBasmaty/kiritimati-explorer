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
import { LandClass, type Flora, type IslandData } from '../world/worldData';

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

const CHUNK = 220;

/** Build chunked InstancedMeshes for a list of plants (island-local coordinates). */
export function instancePlants(plants: readonly Plant[], castShadow = true): THREE.Group {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const buckets = new Map<string, Plant[]>();
  for (const p of plants) {
    const key = `${p.species}:${Math.floor(p.x / CHUNK)},${Math.floor(p.z / CHUNK)}`;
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
      mesh.userData['cullDistance'] = species === 'bush' || species === 'palmLow' ? 360 : 520;
      group.add(mesh);
    }
  }
  return group;
}

interface Density {
  /** Plants per 100 square units for a land class. */
  [cls: number]: number;
}

const FLORA: Record<Flora, { density: Density; pick: (cls: number, nearCoast: boolean, near: boolean, rng: Rng) => Species }> = {
  tropical: {
    density: { [LandClass.FOREST]: 1.6, [LandClass.SCRUB]: 0.5, [LandClass.GRASS]: 0.18, [LandClass.PARK]: 0.5, [LandClass.SAND]: 0.7, [LandClass.URBAN]: 0.15 },
    pick: (cls, coast, near, rng) =>
      coast || cls === LandClass.SAND ? (near ? 'palm' : 'palmLow') : cls === LandClass.SCRUB ? (rng() < 0.6 ? 'bush' : 'roundTree') : rng() < 0.25 ? 'palmLow' : 'roundTree',
  },
  atoll: {
    // Motus are only a few units wide at game scale: pack palms densely so the ring reads as green.
    density: { [LandClass.FOREST]: 28, [LandClass.SCRUB]: 22, [LandClass.GRASS]: 22, [LandClass.PARK]: 15, [LandClass.SAND]: 24, [LandClass.URBAN]: 5 },
    pick: (_c, _coast, near, rng) => (near ? 'palm' : rng() < 0.85 ? 'palmLow' : 'bush'),
  },
  temperate: {
    density: { [LandClass.FOREST]: 1.4, [LandClass.SCRUB]: 0.6, [LandClass.GRASS]: 0.2, [LandClass.PARK]: 0.7, [LandClass.SAND]: 0, [LandClass.URBAN]: 0.12 },
    pick: (cls, _coast, near, rng) => (cls === LandClass.SCRUB ? 'bush' : near && rng() < 0.6 ? 'broadleaf' : 'roundTree'),
  },
  norfolk: {
    density: { [LandClass.FOREST]: 7, [LandClass.SCRUB]: 1.5, [LandClass.GRASS]: 2.2, [LandClass.PARK]: 3, [LandClass.SAND]: 0.05, [LandClass.URBAN]: 1.2 },
    pick: (cls, _coast, _near, rng) => (cls === LandClass.SCRUB ? 'bush' : rng() < 0.7 ? 'pine' : 'roundTree'),
  },
};

/**
 * Scatter plants over the island from its land classes. Deterministic.
 * `scale` sizes plants to the island (props are authored ~1 unit = 1 m).
 */
export function scatterVegetation(data: IslandData, flora: Flora, opts: { seed: number; max: number; scale: number; nearRadius: number }): Plant[] {
  const rng = seededRandom(opts.seed);
  const { density, pick } = FLORA[flora];
  const grid = data.coarse;
  const out: Plant[] = [];
  const area = grid.cell * grid.cell;
  const fine = data.fine;
  for (let j = 0; j < grid.h; j++) {
    for (let i = 0; i < grid.w; i++) {
      const x = grid.x0 + (i + rng()) * grid.cell;
      const z = grid.z0 + (j + rng()) * grid.cell;
      const cls = data.classAt(x, z);
      const d = density[cls] ?? 0;
      // Expected count in this cell; finer grid cells inside the walkable zone get the same density.
      let expected = (d * area) / 100;
      if (fine.contains(x, z)) expected *= 1.15;
      let n = Math.floor(expected) + (rng() < expected % 1 ? 1 : 0);
      while (n-- > 0) {
        const px = grid.x0 + (i + rng()) * grid.cell;
        const pz = grid.z0 + (j + rng()) * grid.cell;
        let h = data.height(px, pz);
        const pcls = data.classAt(px, pz);
        if (flora === 'atoll') {
          // Motus are one or two cells wide, so interpolated height dips toward the sea:
          // trust the land class instead and keep plants just above the waterline.
          if (pcls < LandClass.SAND || pcls > LandClass.PARK) continue;
          h = Math.max(h, 0.55);
        } else {
          if (h < 0.45) continue;
          const slope = Math.abs(data.height(px + 1, pz) - h) + Math.abs(data.height(px, pz + 1) - h);
          if (slope > 1.4) continue;
        }
        const coast = data.height(px + 3, pz) < 0.2 || data.height(px - 3, pz) < 0.2 || data.height(px, pz + 3) < 0.2 || data.height(px, pz - 3) < 0.2;
        const near = Math.hypot(px, pz) < opts.nearRadius;
        out.push({ species: pick(pcls, coast, near, rng), x: px, y: h - 0.15, z: pz, scale: opts.scale * (0.75 + rng() * 0.5), rot: rng() * Math.PI * 2 });
      }
    }
  }
  // Over budget: keep (up to half the budget) near the port, thin the rest evenly.
  let result = out;
  if (out.length > opts.max) {
    const near = out.filter((p) => Math.hypot(p.x, p.z) < opts.nearRadius).slice(0, Math.floor(opts.max * 0.5));
    const far = out.filter((p) => Math.hypot(p.x, p.z) >= opts.nearRadius);
    const keep = (opts.max - near.length) / Math.max(1, far.length);
    result = near.concat(far.filter(() => rng() < keep));
  }
  // The full palm is ~17× the low one: only the closest few hundred get it.
  const full = result.filter((p) => p.species === 'palm').sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  for (const p of full.slice(MAX_FULL_PALMS)) p.species = 'palmLow';
  return result;
}

const MAX_FULL_PALMS = 450;
