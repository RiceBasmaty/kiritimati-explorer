/**
 * Sydney Harbour — stylised interpretation, not a replica.
 *
 * Terrain is a heightfield from the signed distance to hand-drawn coastline
 * polygons: sandy coves and gentle slopes inside the harbour, intentional
 * sandstone cliffs at the Heads. Landmarks: the Opera House (shells cut from
 * spheres, as in the real design), the Harbour Bridge (through-arch with
 * granite pylons), a banded CBD skyline with Sydney Tower, the North Shore and
 * the striped lighthouse at South Head.
 *
 * Authoring frame: harbour runs west → east along +x, opening to the ocean at
 * x ≈ 160; the scene is rotated by ORIENTATION so the Heads face north-east
 * (good for the south-east trade wind).
 */
import * as THREE from 'three';
import { DEG, seededRandom, smoothstep } from '../core/math';
import { Batch } from '../kit/batch';
import { insidePolygon, rotatePolygon, signedDistance, type Polygon } from '../kit/land';
import { addFlag, addHouse, addRock, addTower, addTree } from '../kit/props';
import { buildTerrain, noise2D } from '../kit/terrain';
import { shade } from '../style/palette';
import { polygonCollider } from '../world/colliders';
import { disposeObject } from './dispose';
import type { IslandBuilder, Region } from './types';

const ORIENTATION = -35 * DEG;

const SOUTH_SHORE: Polygon = [
  [-480, 40], [-260, 42], [-200, 32], [-132, 28], [-100, 34], [-82, 46], [-62, 46],
  [-56, 22], [-50, -6], [-30, -6], [-26, 24], [-6, 40], [30, 32], [80, 26], [120, 30],
  [150, 10], [172, 16], [178, 60], [196, 300], [210, 480], [-480, 480],
];
const NORTH_SHORE: Polygon = [
  [-480, -40], [-210, -42], [-132, -48], [-80, -52], [-20, -66], [40, -58], [100, -62],
  [134, -44], [160, -50], [176, -92], [196, -340], [210, -480], [-480, -480],
];
const WEST_CAP: Polygon = [[-560, -46], [-470, -46], [-470, 46], [-560, 46]];
const SHORES = [SOUTH_SHORE, NORTH_SHORE, WEST_CAP];

const OPERA = { x: -40, z: 12 };
const BRIDGE_X = -132;

/** Ground height in the authoring frame. */
function height(x: number, z: number): number {
  const sd = signedDistance(x, z, SHORES);
  if (sd < 0) return Math.max(-12, sd * 0.42);
  // Cliffs at the Heads (intentional), soft beaches and slopes elsewhere.
  const heads = smoothstep(95, 135, x);
  const ramp = 3 - heads * 2.4;
  let h = Math.min(1, sd / ramp) * (0.8 + heads * 4) + smoothstep(ramp, ramp + 22, sd) * (3.2 + heads * 2);
  // Rolling hills inland.
  h += smoothstep(30, 140, sd) * (noise2D(x * 0.012, z * 0.012, 3) - 0.35) * 14;
  return h;
}

/** Flat building pads: buildings sit at the local ground height. */
const groundAt = (x: number, z: number): number => Math.max(0.3, height(x, z));

export const build: IslandBuilder = ({ place, originX, originZ }) => {
  const rng = seededRandom(1932);
  const root = new THREE.Group();
  root.name = `island:${place.id}`;
  root.position.set(originX, 0, originZ);
  root.rotation.y = -ORIENTATION;

  root.add(buildTerrain({ minX: -470, maxX: 250, minZ: -470, maxZ: 470, step: 5, height, cullBelow: -7, seed: 4 }));

  const b = new Batch(150);
  buildOperaHouse(b);
  buildBridge(b);
  buildCity(b, rng);
  buildNorthShore(b, rng);
  buildHeads(b, rng);
  root.add(b.build('sydney'));

  const toWorld = (p: Polygon): Array<[number, number]> => rotatePolygon(p, ORIENTATION).map(([x, z]) => [x + originX, z + originZ]);
  const point = (x: number, z: number): [number, number] => toWorld([[x, z]])[0]!;
  const [hx, hz] = point(10, -12);
  const sheltered: Region[] = [{ x: hx, z: hz, radius: 280 }];
  const [sx, sz] = point(-96, -24);

  return {
    group: root,
    colliders: SHORES.map((p) => polygonCollider(toWorld(p))),
    sheltered,
    spawn: { x: sx, z: sz, heading: 90 * DEG + ORIENTATION },
    dispose: () => disposeObject(root),
  };
};

// ---------------------------------------------------------------------------
// Opera House
// ---------------------------------------------------------------------------

/** Centre of the sphere through four points (circumsphere). */
function circumcentre(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): THREE.Vector3 {
  // Solve 2(p_i − a)·x = |p_i|² − |a|² for i = b, c, d.
  const rows = [b, c, d].map((p) => [2 * (p.x - a.x), 2 * (p.y - a.y), 2 * (p.z - a.z), p.lengthSq() - a.lengthSq()]);
  const m = new THREE.Matrix3().set(rows[0]![0]!, rows[0]![1]!, rows[0]![2]!, rows[1]![0]!, rows[1]![1]!, rows[1]![2]!, rows[2]![0]!, rows[2]![1]!, rows[2]![2]!);
  return new THREE.Vector3(rows[0]![3]!, rows[1]![3]!, rows[2]![3]!).applyMatrix3(m.invert());
}

/**
 * One Opera House shell: two spherical triangles (left and right halves)
 * cut from a single sphere, meeting at a ridge that rises to a tip over the
 * open front. Opening faces -z.
 */
function shellGeometry(width: number, depth: number, h: number, subdiv = 7): THREE.BufferGeometry {
  const T = new THREE.Vector3(0, h, -depth * 0.18);
  const L = new THREE.Vector3(-width / 2, 0, 0);
  const R = new THREE.Vector3(width / 2, 0, 0);
  const B = new THREE.Vector3(0, 0, depth);
  const C = circumcentre(T, L, R, B);
  const radius = C.distanceTo(T);
  const onSphere = (p: THREE.Vector3): THREE.Vector3 => p.clone().sub(C).setLength(radius).add(C);
  const pos: number[] = [];
  const patch = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    const P = (i: number, j: number): THREE.Vector3 => {
      const u = i / subdiv, v = j / subdiv;
      return onSphere(a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v));
    };
    for (let i = 0; i < subdiv; i++) {
      for (let j = 0; j < subdiv - i; j++) {
        const p0 = P(i, j), p1 = P(i + 1, j), p2 = P(i, j + 1);
        pos.push(...p0.toArray(), ...p1.toArray(), ...p2.toArray());
        if (i + j < subdiv - 1) {
          const p3 = P(i + 1, j + 1);
          pos.push(...p1.toArray(), ...p3.toArray(), ...p2.toArray());
        }
      }
    }
  };
  patch(L, B, T);
  patch(T, B, R);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Recessed glass wall filling a shell's front opening, with bronze mullions. */
function glassWall(width: number, h: number, depth: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const T = [0, h * 0.94, -depth * 0.12];
  const cols = 6;
  const pos: number[] = [];
  for (let i = 0; i < cols; i++) {
    const x0 = -width / 2 + (width * i) / cols, x1 = x0 + width / cols;
    pos.push(x0, 0, 0.5, x1, 0, 0.5, T[0]!, T[1]!, T[2]! + 0.5);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

function buildOperaHouse(b: Batch): void {
  const { x, z } = OPERA;
  const base = groundAt(x, z);
  const podiumH = 3.2;
  const podiumTone = shade('sand', 1.0, 'timber', 0.1);
  b.add(new THREE.BoxGeometry(21, podiumH, 31), podiumTone, [x, base + podiumH / 2 - 0.4, z], [0, 0, 0], 1, { ao: 2 });
  // Monumental steps on the city (south) side.
  for (let i = 0; i < 4; i++) {
    b.add(new THREE.BoxGeometry(17, 0.8, 2.2), podiumTone, [x, base + 0.4 + i * 0.7, z + 17.5 - i * 1.6]);
  }
  const top = base + podiumH - 0.4;
  const tile = shade('whitewash', 1);
  const tileAlt = shade('whitewash', 0.92, 'sand', 0.25);
  const tiles = { faceColor: (_x: number, _y: number, _z: number, f: number) => ((f >> 1) % 3 === 0 ? tileAlt : tile), jitter: 0.015, doubleSide: true } as const;

  // Two halls side by side; shells step down toward the back (south).
  const halls = [
    { dx: -5.2, shells: [[-12.5, 9.5, 7.5, 15.5], [-6.5, 8.5, 6.5, 12.5], [-1.5, 7.2, 5.5, 9.5]] },
    { dx: 5.2, shells: [[-10.5, 8.5, 6.8, 13], [-5, 7.6, 6, 10.5], [0, 6.6, 5, 8]] },
  ] as const;
  for (const hall of halls) {
    for (const [dz, w, d, h] of hall.shells) {
      b.add(shellGeometry(w, d, h), 'whitewash', [x + hall.dx, top, z + dz], [0, 0, 0], 1, tiles);
      b.add(glassWall(w * 0.92, h * 0.9, d), shade('glass', 0.75, 'timber', 0.2), [x + hall.dx, top, z + dz], [0, 0, 0], 1, { doubleSide: true, jitter: 0.08 });
    }
    // Smaller shell facing backwards to close each hall.
    b.add(shellGeometry(6.5, 4.5, 7), 'whitewash', [x + hall.dx, top, z + 8.5], [0, Math.PI, 0], 1, tiles);
  }
  // Restaurant shells on the south-west corner.
  b.add(shellGeometry(4.6, 3.5, 5.5), 'whitewash', [x - 7.5, top, z + 11.5], [0, 0.4, 0], 1, tiles);
  b.add(shellGeometry(3.6, 2.8, 4), 'whitewash', [x - 7.8, top, z + 14], [0, Math.PI + 0.4, 0], 1, tiles);
}

// ---------------------------------------------------------------------------
// Harbour Bridge
// ---------------------------------------------------------------------------

function strut(b: Batch, a: THREE.Vector3, c: THREE.Vector3, thick: number, token: Parameters<Batch['add']>[1]): void {
  const len = a.distanceTo(c);
  const g = new THREE.BoxGeometry(thick, thick, len);
  const mid = a.clone().add(c).multiplyScalar(0.5);
  const dir = c.clone().sub(a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir));
  b.add(g, token, [mid.x, mid.y, mid.z]);
}

function buildBridge(b: Batch): void {
  const zS = 30, zN = -50;
  const span = zS - zN;
  const deckY = 14;
  const steel = shade('rock', 0.85, 'ink', 0.15);
  const archY = (t: number, peak: number, foot: number): number => foot + (peak - foot) * (1 - (2 * t - 1) ** 2);
  const SEGS = 18;
  const P = (side: number, t: number, peak: number, foot: number): THREE.Vector3 => new THREE.Vector3(BRIDGE_X + side, archY(t, peak, foot), zS - t * span);

  for (const side of [-4.5, 4.5]) {
    for (let i = 0; i < SEGS; i++) {
      const t0 = i / SEGS, t1 = (i + 1) / SEGS;
      strut(b, P(side, t0, 32, 5), P(side, t1, 32, 5), 1.3, steel); // upper chord
      strut(b, P(side, t0, 27, 2.5), P(side, t1, 27, 2.5), 1.1, steel); // lower chord
      // Truss diagonals between the chords: the "coathanger" texture.
      strut(b, P(side, t0, 27, 2.5), P(side, t1, 32, 5), 0.45, steel);
      strut(b, P(side, t1, 27, 2.5), P(side, t1, 32, 5), 0.45, steel);
      // Hangers from the lower chord down to the deck.
      const low = archY(t1, 27, 2.5);
      if (low > deckY + 1 && i < SEGS - 1) strut(b, new THREE.Vector3(BRIDGE_X + side, low, zS - t1 * span), new THREE.Vector3(BRIDGE_X + side, deckY, zS - t1 * span), 0.3, steel);
    }
  }
  for (let i = 2; i <= SEGS - 2; i += 2) {
    const t = i / SEGS;
    strut(b, P(-4.5, t, 32, 5), P(4.5, t, 32, 5), 0.5, steel);
  }
  // Deck with a darker roadway.
  b.add(new THREE.BoxGeometry(11, 1.4, span + 46), steel, [BRIDGE_X, deckY, (zS + zN) / 2]);
  b.add(new THREE.BoxGeometry(9, 0.2, span + 46), 'ink', [BRIDGE_X, deckY + 0.8, (zS + zN) / 2]);
  // Granite pylons: tapered towers with a cap and a slot through the middle.
  const granite = shade('sand', 0.95, 'rock', 0.35);
  for (const z of [zS + 5, zN - 5]) {
    for (const side of [-5, 5]) {
      const g = new THREE.CylinderGeometry(2.6 * Math.SQRT2, 3.2 * Math.SQRT2, 26, 4);
      g.rotateY(Math.PI / 4);
      b.add(g, granite, [BRIDGE_X + side, 13 + groundAt(BRIDGE_X, z) - 3, z], [0, 0, 0], [1, 1, 1.25], { ao: 4 });
      b.add(new THREE.BoxGeometry(4.8, 1.4, 6.6), shade('sand', 0.95), [BRIDGE_X + side, 26 + groundAt(BRIDGE_X, z) - 3, z]);
    }
  }
  // Flags on the crown.
  addFlag(b, BRIDGE_X - 1.5, 32.6, zS - span / 2, 4, 'deepWater', 0.8);
  addFlag(b, BRIDGE_X + 1.5, 32.6, zS - span / 2, 4, 'roofRed', 0.8);
}

// ---------------------------------------------------------------------------
// City, suburbs, Heads
// ---------------------------------------------------------------------------

function buildCity(b: Batch, rng: () => number): void {
  const walls = ['whitewash', 'sand', 'rock', 'whitewash', 'glass'] as const;
  const placed: Array<[number, number, number]> = [];
  for (let i = 0; i < 120 && placed.length < 70; i++) {
    const x = -260 + rng() * 220;
    const z = 66 + rng() * 170;
    if (!insidePolygon(x, z, SOUTH_SHORE)) continue;
    const w = 7 + rng() * 6;
    if (placed.some(([px, pz, pw]) => Math.abs(px - x) < (pw + w) / 2 + 1.5 && Math.abs(pz - z) < (pw + w) / 2 + 1.5)) continue;
    const cbd = Math.max(0, 1 - Math.hypot(x + 110, z - 105) / 85);
    const h = 9 + rng() * 9 + cbd * cbd * (28 + rng() * 38);
    addTower(b, x, groundAt(x, z) - 0.3, z, w, 7 + rng() * 6, h, walls[Math.floor(rng() * walls.length)]!, rng);
    placed.push([x, z, w]);
  }
  // Sydney Tower: slender shaft, golden turret, spire. The skyline's anchor.
  const tx = -112, tz = 118, g0 = groundAt(tx, tz);
  b.add(new THREE.CylinderGeometry(1.1, 1.5, 52, 8), 'whitewash', [tx, g0 + 26, tz], [0, 0, 0], 1, { ao: 4 });
  const gold = shade('sand', 1.05, 'sun', 0.4);
  b.add(new THREE.CylinderGeometry(4.2, 3.6, 5, 12), gold, [tx, g0 + 54, tz]);
  b.add(new THREE.CylinderGeometry(3.8, 4.2, 1.2, 12), 'glass', [tx, g0 + 57, tz]);
  b.add(new THREE.CylinderGeometry(0.25, 0.4, 12, 5), 'whitewash', [tx, g0 + 63.5, tz]);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    strut(b, new THREE.Vector3(tx + Math.cos(a) * 3.8, g0 + 4, tz + Math.sin(a) * 3.8), new THREE.Vector3(tx + Math.cos(a) * 1.4, g0 + 51, tz + Math.sin(a) * 1.4), 0.15, 'rock');
  }
  // Royal Botanic Garden around Farm Cove.
  for (let i = 0; i < 46; i++) {
    const x = -24 + rng() * 70;
    const z = 44 + rng() * 60;
    if (insidePolygon(x, z, SOUTH_SHORE) && height(x, z) > 1.2) addTree(b, x, groundAt(x, z), z, rng, 1.15);
  }
  // Eastern suburbs: cottages and trees toward the Heads.
  for (let i = 0; i < 90; i++) {
    const x = 40 + rng() * 130;
    const z = 42 + rng() * 170;
    if (!insidePolygon(x, z, SOUTH_SHORE) || height(x, z) < 1.5) continue;
    if (rng() > 0.45) addHouse(b, x, groundAt(x, z), z, rng() * Math.PI, rng, rng() > 0.7 ? 'sand' : 'whitewash');
    else addTree(b, x, groundAt(x, z), z, rng);
  }
}

function buildNorthShore(b: Batch, rng: () => number): void {
  for (let i = 0; i < 220; i++) {
    const x = -300 + rng() * 460;
    const z = -62 - rng() * 230;
    if (!insidePolygon(x, z, NORTH_SHORE) || height(x, z) < 1.8) continue;
    if (rng() > 0.55) addHouse(b, x, groundAt(x, z), z, rng() * Math.PI, rng, rng() > 0.6 ? 'sand' : 'whitewash');
    else addTree(b, x, groundAt(x, z), z, rng, 1 + rng() * 0.5);
  }
  for (let i = 0; i < 9; i++) {
    const x = -125 + rng() * 45, z = -78 - rng() * 35;
    addTower(b, x, groundAt(x, z) - 0.3, z, 8, 8, 16 + rng() * 22, rng() > 0.5 ? 'glass' : 'whitewash', rng);
  }
}

/** Sandstone headlands: rocks at the cliff foot, bush on top, the lighthouse. */
function buildHeads(b: Batch, rng: () => number): void {
  for (let i = 0; i < 26; i++) {
    const x = 120 + rng() * 70;
    const z = (rng() > 0.5 ? 1 : -1) * (20 + rng() * 200);
    const h = height(x, z);
    if (h > -1.5 && h < 2.5) addRock(b, x, Math.max(h, -0.4), z, 1.2 + rng() * 2.4, rng, rng() > 0.5 ? 'rock' : 'sand');
  }
  for (let i = 0; i < 60; i++) {
    const x = 110 + rng() * 80;
    const z = (rng() > 0.5 ? 1 : -1) * (30 + rng() * 220);
    if (height(x, z) > 5) addTree(b, x, groundAt(x, z), z, rng, 0.7 + rng() * 0.3);
  }
  // Red-and-white striped lighthouse on South Head.
  const lx = 166, lz = 28, g = groundAt(lx, lz);
  for (let i = 0; i < 5; i++) {
    const r0 = 1.9 - i * 0.18, r1 = 1.9 - (i + 1) * 0.18;
    b.add(new THREE.CylinderGeometry(r1, r0, 2.4, 10), i % 2 === 0 ? 'whitewash' : 'roofRed', [lx, g + 1.2 + i * 2.4, lz], [0, 0, 0], 1, { ao: i === 0 ? 2 : 0 });
  }
  b.add(new THREE.CylinderGeometry(1.15, 1.15, 1.5, 10), 'glass', [lx, g + 12.75, lz]);
  b.add(new THREE.ConeGeometry(1.5, 1.6, 10), 'roofRed', [lx, g + 14.3, lz]);
}
