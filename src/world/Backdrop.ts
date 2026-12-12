/**
 * The Australian east coast beyond Sydney's port zone (Jervis Bay to Cape
 * York), as a low-detail backdrop at the ocean's compression: the real
 * coastline (public/world/backdrop.ppz, from `npm run geo:layout`) with a
 * dry-green eucalypt land band, beaches and sandstone cliffs along the shore,
 * and the Gold Coast skyline. It is scenery to sail past, not a place: no
 * tiles, no colliders beyond the coast rings, no docking.
 *
 * Room is left offshore for the Great Barrier Reef (not drawn yet).
 *
 * Not drawn yet: town lights (the game is set at golden hour; they belong with
 * the day–night cycle).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seededRandom } from '../core/math';
import { noise2D } from '../kit/terrain';
import { paintedMesh } from '../style/materials';
import { shade } from '../style/palette';
import { polygonCollider, type Collider } from './colliders';

interface BackdropDoc {
  format: number;
  kind: 'backdrop';
  /** Flattened rings [x0, z0, x1, z1, …] in world game metres. */
  rings: number[][];
  /** 1 = the ring is a hole of the preceding outer ring. */
  hole: number[];
  coast: number[][];
}

/** Gold Coast (Surfers Paradise) towers: lon360, lat; heights in metres. // VERIFY: tallest ≈ 322 m (Q1). */
const GOLD_COAST = { lon: 153.43, lat: -28.0, spreadM: 2600, towers: 46, tallest: 322 };

export interface Backdrop {
  group: THREE.Group;
  colliders: Collider[];
  dispose(): void;
}

export async function loadBackdrop(
  inflate: (b: ArrayBuffer) => Promise<ArrayBuffer>,
  toWorld: (lon: number, lat: number) => [number, number],
  signal?: AbortSignal,
): Promise<Backdrop> {
  const res = await fetch(`${import.meta.env.BASE_URL}world/backdrop.ppz`, signal ? { signal } : {});
  if (!res.ok) throw new Error(`backdrop.ppz: HTTP ${res.status}`);
  const doc = JSON.parse(new TextDecoder().decode(await inflate(await res.arrayBuffer()))) as BackdropDoc;
  if (doc.kind !== 'backdrop') throw new Error('not a backdrop file');
  return buildBackdrop(doc, toWorld);
}

export function buildBackdrop(doc: BackdropDoc, toWorld: (lon: number, lat: number) => [number, number]): Backdrop {
  const group = new THREE.Group();
  group.name = 'backdrop:au-east-coast';
  const rng = seededRandom(1770);

  // Land band: flat shapes (outer rings with their holes) a little above the sea.
  const shapes: THREE.Shape[] = [];
  const colliders: Collider[] = [];
  for (let i = 0; i < doc.rings.length; i++) {
    const r = doc.rings[i]!;
    const pts: THREE.Vector2[] = [];
    // Shape space is (x, -z) so the rotation to the ground plane keeps the winding.
    for (let k = 0; k < r.length; k += 2) pts.push(new THREE.Vector2(r[k]!, -r[k + 1]!));
    if (doc.hole[i]) shapes[shapes.length - 1]?.holes.push(new THREE.Path(pts));
    else {
      shapes.push(new THREE.Shape(pts));
      const ring: Array<[number, number]> = [];
      for (let k = 0; k < r.length; k += 2) ring.push([r[k]!, r[k + 1]!]);
      if (ring.length >= 3) colliders.push(polygonCollider(ring, 0, 0));
    }
  }
  const land = new THREE.ShapeGeometry(shapes);
  land.rotateX(-Math.PI / 2);
  land.translate(0, 3, 0);
  const landMesh = paintedMesh(land, shade('foliageDark', 0.9, 'sand', 0.35), { faceColor: (x, _y, z) => (noise2D(x * 0.0004, z * 0.0004) > 0.25 ? shade('foliageDark', 0.8, 'rock', 0.25) : null) });
  landMesh.castShadow = false;
  landMesh.name = 'backdrop-land';
  group.add(landMesh);

  // Shoreline: sandstone cliffs where a slow noise says "headland", beaches elsewhere.
  const beach: THREE.BufferGeometry[] = [];
  const cliff: THREE.BufferGeometry[] = [];
  for (const line of doc.coast) {
    for (let k = 2; k < line.length; k += 2) {
      const ax = line[k - 2]!, az = line[k - 1]!, bx = line[k]!, bz = line[k + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const yaw = Math.atan2(bx - ax, bz - az);
      const headland = noise2D(mx * 0.00025 + 3.1, mz * 0.00025 - 1.7) > 0.35;
      if (headland) {
        const h = 25 + rng() * 45;
        const g = new THREE.BoxGeometry(60, h, len + 20);
        g.rotateY(yaw);
        g.translate(mx, h / 2 - 2, mz);
        cliff.push(g);
      } else {
        const g = new THREE.BoxGeometry(90, 3, len + 10);
        g.rotateY(yaw);
        g.translate(mx, 1.6, mz);
        beach.push(g);
      }
    }
  }
  if (beach.length) group.add(named(paintedMesh(mergeGeometries(beach)!, 'sand'), 'backdrop-beach', false));
  if (cliff.length) group.add(named(paintedMesh(mergeGeometries(cliff)!, shade('sand', 0.82, 'timber', 0.3), { ao: 8 }), 'backdrop-cliffs', false));

  // Eucalypt woodland: rounded olive canopies in clumps a little inland of the coast.
  const canopy = new THREE.IcosahedronGeometry(1, 0);
  const trees: THREE.BufferGeometry[] = [];
  for (const line of doc.coast) {
    for (let k = 0; k < line.length; k += 2) {
      if (rng() > 0.55) continue;
      for (let n = 0; n < 6; n++) {
        const x = line[k]! + (rng() - 0.5) * 2400;
        const z = line[k + 1]! + (rng() - 0.5) * 2400;
        if (!inside(doc, x, z)) continue;
        const s = 30 + rng() * 40;
        const g = canopy.clone();
        g.scale(s, s * (0.7 + rng() * 0.3), s);
        g.translate(x, 3 + s * 0.6, z);
        trees.push(g);
      }
    }
  }
  if (trees.length) {
    const m = paintedMesh(mergeGeometries(trees)!, shade('foliageDark', 0.85, 'rock', 0.3), { jitter: 0.08 });
    group.add(named(m, 'backdrop-eucalypts', false));
  }
  canopy.dispose();

  // Gold Coast skyline: a dense ribbon of towers behind the beach at Surfers Paradise.
  const [gx, gz] = toWorld(GOLD_COAST.lon, GOLD_COAST.lat);
  const towers: THREE.BufferGeometry[] = [];
  for (let i = 0; i < GOLD_COAST.towers; i++) {
    const t = (i / GOLD_COAST.towers - 0.5) * 2 * GOLD_COAST.spreadM;
    const x = gx - 250 - rng() * 500, z = gz + t;
    const h = i === Math.floor(GOLD_COAST.towers * 0.45) ? GOLD_COAST.tallest : 60 + rng() ** 2 * 200;
    const w = 25 + rng() * 25;
    const g = new THREE.BoxGeometry(w, h, w * (0.8 + rng() * 0.6));
    g.translate(x, h / 2, z);
    towers.push(g);
  }
  group.add(named(paintedMesh(mergeGeometries(towers)!, shade('whitewash', 0.92, 'glass', 0.35), { ao: 30 }), 'backdrop-gold-coast', true));

  return {
    group,
    colliders,
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}

function named(m: THREE.Mesh, name: string, shadow: boolean): THREE.Mesh {
  m.name = name;
  m.castShadow = shadow;
  m.receiveShadow = false;
  return m;
}

/** Even–odd point-in-polygon over all rings (holes included). */
function inside(doc: BackdropDoc, x: number, z: number): boolean {
  let c = false;
  for (const r of doc.rings) {
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = r[2 * i]!, zi = r[2 * i + 1]!, xj = r[2 * j]!, zj = r[2 * j + 1]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
  }
  return c;
}
