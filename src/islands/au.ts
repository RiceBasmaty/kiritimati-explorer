/**
 * Sydney Harbour (Phase 1 placeholder, hero island in later phases).
 *
 * A stylised interpretation, not a replica: a sandstone-cliffed harbour with
 * the Opera House on its point, the Harbour Bridge arch, a city skyline, the
 * North Shore and the striped lighthouse at the Heads.
 *
 * Authoring frame: the harbour runs west → east along +x, opening to the
 * ocean at x ≈ 160. The whole scene is then rotated by ORIENTATION so the
 * Heads face the north-east, which suits the south-east trade wind.
 */
import * as THREE from 'three';
import { DEG, seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { insidePolygon, landMesh, rotatePolygon, type Polygon } from '../kit/land';
import { flatMaterial } from '../kit/materials';
import { addHouse, addTower, addTree } from '../kit/props';
import { polygonCollider } from '../world/colliders';
import { disposeObject } from './dispose';
import type { IslandBuilder, Region } from './types';

/** Compass rotation applied to the authored layout (negative = anticlockwise). */
const ORIENTATION = -35 * DEG;
const LAND_H = 3;

const SOUTH_SHORE: Polygon = [
  [-480, 40], [-260, 42], [-200, 32], [-132, 28], [-100, 34], [-82, 46], [-62, 46],
  [-56, 22], [-50, -6], [-30, -6], [-26, 24], [-6, 40], [30, 32], [80, 26], [120, 30],
  [150, 10], [172, 16], [178, 60], [196, 300], [210, 640], [-480, 640],
];

const NORTH_SHORE: Polygon = [
  [-480, -40], [-210, -42], [-132, -48], [-80, -52], [-20, -66], [40, -58], [100, -62],
  [134, -44], [160, -50], [176, -92], [196, -340], [210, -640], [-480, -640],
];

/** Closes the harbour to the west so you can't sail up an infinite river. */
const WEST_CAP: Polygon = [
  [-560, -46], [-478, -46], [-478, 46], [-560, 46],
];

/** Bennelong Point centre (authoring frame), where the Opera House sits. */
const OPERA = { x: -40, z: 12 };
/** Harbour Bridge axis (authoring frame): spans north–south at this x. */
const BRIDGE_X = -132;

export const build: IslandBuilder = ({ place, originX, originZ }) => {
  const rng = seededRandom(1932);
  const root = new THREE.Group();
  root.name = `island:${place.id}`;
  root.position.set(originX, 0, originZ);
  // Heading convention is clockwise; three.js rotation.y is anticlockwise.
  root.rotation.y = -ORIENTATION;

  const shores = [SOUTH_SHORE, NORTH_SHORE, WEST_CAP];
  for (const poly of shores) root.add(landMesh(poly, { height: LAND_H, top: 'grass', side: 'sandstone' }));

  const batch = new Batch();
  buildOperaHouse(batch);
  buildBridge(batch);
  buildCity(batch, rng);
  buildNorthShore(batch, rng);
  buildLighthouse(batch, 168, 22);
  // Circular Quay wharf.
  batch.add(new THREE.BoxGeometry(18, 1, 6), flatMaterial('concrete'), [-72, 1.2, 43]);
  root.add(batch.build('sydney'));

  // Colliders and regions in world space (rotate + translate the authored data).
  const toWorld = (p: Polygon): Array<[number, number]> =>
    rotatePolygon(p, ORIENTATION).map(([x, z]) => [x + originX, z + originZ]);
  const point = (x: number, z: number): [number, number] => toWorld([[x, z]])[0]!;

  const colliders = shores.map((p) => polygonCollider(toWorld(p)));
  // Bridge pylons stand on land already; the arch feet sit at the shoreline.
  const [hx, hz] = point(40, -12);
  const sheltered: Region[] = [{ x: hx, z: hz, radius: 260 }];
  const [sx, sz] = point(-80, -18);
  // Spawn facing out towards the Heads.
  const spawn = { x: sx, z: sz, heading: 90 * DEG + ORIENTATION };

  return {
    group: root,
    colliders,
    shallows: [],
    sheltered,
    spawn,
    dispose: () => disposeObject(root),
  };
};

/** Stylised Opera House: two rows of interlocking shells on a sandstone podium. */
function buildOperaHouse(b: Batch): void {
  const { x, z } = OPERA;
  const podiumH = 3;
  b.add(new THREE.BoxGeometry(20, podiumH, 30), flatMaterial('sandstone'), [x, LAND_H + podiumH / 2 - 0.5, z]);
  // Steps up from the city side.
  b.add(new THREE.BoxGeometry(22, 1.4, 6), flatMaterial('sandstone'), [x, LAND_H + 0.2, z + 19]);

  const shellMat = flatMaterial('white', { doubleSide: true });
  const top = LAND_H + podiumH - 0.5;
  // Each hall: shells growing toward the south (+z), mouths open to the harbour (-z).
  const halls = [
    { dx: -5.5, shells: [[-12, 5.5], [-6, 8.5], [1, 11], [8, 9]] as const },
    { dx: 5.5, shells: [[-10, 4.5], [-4, 7.5], [3, 9.5], [9, 7.5]] as const },
  ];
  for (const hall of halls) {
    for (const [dz, size] of hall.shells) {
      // Half a hemisphere: bulges toward +z, open face toward -z.
      const g = new THREE.SphereGeometry(1, 8, 5, 0, Math.PI, 0, Math.PI / 2);
      b.add(g, shellMat, [x + hall.dx, top, z + dz], [-0.32, 0, 0], [size * 0.42, size * 1.25, size * 0.95]);
    }
  }
  // Small restaurant shells on the south-west corner.
  for (const [dx, dz, size] of [[-9, 14, 3.4], [-9, 17, 2.6]] as const) {
    const g = new THREE.SphereGeometry(1, 7, 4, 0, Math.PI, 0, Math.PI / 2);
    b.add(g, shellMat, [x + dx, top, z + dz], [-0.3, Math.PI, 0], [size * 0.5, size * 1.2, size]);
  }
}

/** Stylised Harbour Bridge: through-arch with upper and lower chords, hangers, deck and granite pylons. */
function buildBridge(b: Batch): void {
  const zS = 30; // south abutment
  const zN = -50; // north abutment
  const span = zS - zN;
  const mid = (zS + zN) / 2;
  const deckY = 14;
  const steel = flatMaterial('steel');
  const granite = flatMaterial('sandstone');

  const archY = (t: number, peak: number, foot: number): number => foot + (peak - foot) * (1 - (2 * t - 1) ** 2);
  const SEGS = 16;
  for (const side of [-4, 4]) {
    const x = BRIDGE_X + side;
    for (const [peak, foot, thick] of [[31, 4, 1.4], [27, 2.5, 1.1]] as const) {
      for (let i = 0; i < SEGS; i++) {
        const t0 = i / SEGS, t1 = (i + 1) / SEGS;
        const z0 = zS - t0 * span, z1 = zS - t1 * span;
        const y0 = archY(t0, peak, foot), y1 = archY(t1, peak, foot);
        const len = Math.hypot(z1 - z0, y1 - y0);
        const angle = Math.atan2(y1 - y0, z0 - z1); // rise along -z
        b.add(new THREE.BoxGeometry(thick, thick, len), steel, [x, (y0 + y1) / 2, (z0 + z1) / 2], [angle, 0, 0]);
      }
    }
    // Hangers / verticals between chords and deck.
    for (let i = 1; i < SEGS; i++) {
      const t = i / SEGS;
      const z = zS - t * span;
      const yTop = archY(t, 31, 4);
      const yLow = Math.min(archY(t, 27, 2.5), deckY);
      const yBottom = Math.min(yLow, deckY);
      const h = yTop - yBottom;
      if (h > 0.5) b.add(new THREE.BoxGeometry(0.35, h, 0.35), steel, [x, yBottom + h / 2, z]);
    }
  }
  // Cross bracing at the crown.
  for (let i = 3; i <= SEGS - 3; i += 2) {
    const t = i / SEGS;
    b.add(new THREE.BoxGeometry(8, 0.5, 0.5), steel, [BRIDGE_X, archY(t, 31, 4) - 0.4, zS - t * span]);
  }
  // Deck runs well onto both shores.
  b.add(new THREE.BoxGeometry(10, 1.2, span + 40), steel, [BRIDGE_X, deckY, mid]);
  // Granite pylons at each end.
  for (const z of [zS + 4, zN - 4]) {
    for (const side of [-5, 5]) {
      b.add(new THREE.BoxGeometry(4, 24, 6), granite, [BRIDGE_X + side, 12, z]);
      b.add(new THREE.BoxGeometry(4.6, 1.2, 6.6), granite, [BRIDGE_X + side, 24.4, z]);
    }
  }
}

function buildCity(b: Batch, rng: () => number): void {
  const mats = ['concrete', 'white', 'glass', 'sandstone', 'concrete', 'glass'] as const;
  for (let i = 0; i < 70; i++) {
    const x = -250 + rng() * 200;
    const z = 62 + rng() * 170;
    if (!insidePolygon(x, z, SOUTH_SHORE)) continue;
    // Taller towers cluster in the CBD just south-west of Circular Quay.
    const cbd = Math.max(0, 1 - Math.hypot(x + 110, z - 100) / 90);
    const h = 8 + rng() * 10 + cbd * cbd * (30 + rng() * 40);
    const w = 7 + rng() * 7;
    addTower(b, x, LAND_H, z, w, 7 + rng() * 7, h, mats[Math.floor(rng() * mats.length)]!);
  }
  // Royal Botanic Garden around Farm Cove.
  for (let i = 0; i < 40; i++) {
    const x = -24 + rng() * 70;
    const z = 44 + rng() * 60;
    if (insidePolygon(x, z, SOUTH_SHORE)) addTree(b, x, LAND_H, z, rng, 1.1);
  }
  // Eastern suburbs: low houses toward the Heads.
  for (let i = 0; i < 60; i++) {
    const x = 50 + rng() * 120;
    const z = 40 + rng() * 160;
    if (!insidePolygon(x, z, SOUTH_SHORE)) continue;
    if (rng() > 0.4) addHouse(b, x, LAND_H, z, rng() * Math.PI, rng);
    else addTree(b, x, LAND_H, z, rng);
  }
}

function buildNorthShore(b: Batch, rng: () => number): void {
  for (let i = 0; i < 160; i++) {
    const x = -300 + rng() * 470;
    const z = -60 - rng() * 220;
    if (!insidePolygon(x, z, NORTH_SHORE)) continue;
    // Keep a clear strip along the cliff edge.
    if (insidePolygon(x, z + 8, NORTH_SHORE) === false) continue;
    if (rng() > 0.55) addHouse(b, x, LAND_H, z, rng() * Math.PI, rng, rng() > 0.5 ? 'white' : 'sand');
    else addTree(b, x, LAND_H, z, rng, 1 + rng() * 0.4);
  }
  // A few North Sydney towers by the bridge.
  for (let i = 0; i < 8; i++) addTower(b, -120 + rng() * 40, LAND_H, -75 - rng() * 30, 8, 8, 15 + rng() * 25, 'glass');
}

/** Red-and-white striped lighthouse on South Head. */
function buildLighthouse(b: Batch, x: number, z: number): void {
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    const r0 = 1.8 - i * 0.18, r1 = 1.8 - (i + 1) * 0.18;
    b.add(new THREE.CylinderGeometry(r1, r0, 2.2, 8), flatMaterial(i % 2 === 0 ? 'white' : 'roofRed'), [x, LAND_H + 1.1 + i * 2.2, z]);
  }
  b.add(new THREE.CylinderGeometry(1.1, 1.1, 1.4, 8), flatMaterial('glass'), [x, LAND_H + bands * 2.2 + 0.7, z]);
  b.add(new THREE.ConeGeometry(1.4, 1.4, 8), flatMaterial('roofRed'), [x, LAND_H + bands * 2.2 + 2.1, z]);
}
