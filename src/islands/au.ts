/**
 * Sydney Harbour (Port Jackson) from real data.
 *
 * Terrain, coastline, parks and OSM building footprints are baked by
 * tools/geo (public/world/au.bin). This module adds the hand-modelled hero
 * landmarks at their real positions (projected with the island's lens, so
 * they line up with the baked coast), OSM street trees, the spawn in Sydney
 * Cove, the sheltered inner harbour and the tutorial goal at the Heads.
 *
 * Scale: inside the walkable zone 1 m = 0.12 units (`islandScale`), so
 * landmarks keep their real footprints and relative heights, with one
 * exception: the Harbour Bridge is stretched vertically so the deck clears
 * the boat's mast (the boat is drawn far larger than a real yacht at this
 * scale). Its plan (pylons on Dawes Point and Milsons Point) is true.
 */
import * as THREE from 'three';
import { DEG, seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { addFlag, addRock } from '../kit/props';
import { shade } from '../style/palette';
import { circleCollider } from '../world/colliders';
import { IslandData } from '../world/worldData';
import { buildCity } from './buildings';
import { buildRealIsland, type Decoration } from './real';
import type { IslandBuilder, IslandBuildContext } from './types';
import type { Plant } from './vegetation';

/** Real-world anchors (lon, lat; WGS84). */
const SITES = {
  // OSM footprint centroid of the Opera House podium; long axis 9° east of north.
  opera: { lon: 151.21512, lat: -33.85711, bearing: 9 },
  // Water crossing of the Bradfield Highway (Overture/OSM): 460 m at 27.5°. Pylons stand just beyond each shore.
  bridge: { lon: 151.21065, lat: -33.85226, bearing: 27.5, pylonSpanM: 503 },
  // OSM footprint of Customs House, long axis east–west, facing Circular Quay.
  customs: { lon: 151.21064, lat: -33.86134, bearing: 96 },
  sydneyTower: { lon: 151.2089, lat: -33.8705 }, // VERIFY: position of Sydney Tower Eye
  // OSM footprint of Fort Denison: 82 × 27 m island, long axis 57°.
  denison: { lon: 151.22562, lat: -33.85486, bearing: 57 },
  lunaPark: { lon: 151.2099, lat: -33.8481, bearing: 175 }, // VERIFY: gateway position and the direction it faces (toward the harbour)
  hornby: { lon: 151.2878, lat: -33.8338 }, // VERIFY: Hornby Lighthouse, South Head
  spawn: { lon: 151.2105, lat: -33.8582 }, // Sydney Cove, off Circular Quay
  heads: { lon: 151.2985, lat: -33.8275 }, // just outside the Heads
  innerHarbour: { lon: 151.2235, lat: -33.8525 },
} as const;

/** Real heights in metres. */
const HEIGHTS = {
  operaShell: 67, // VERIFY: highest shell above sea level
  bridgeDeck: 49,
  customs: 25, // VERIFY
  sydneyTower: 309,
  sydneyTowerTurret: 250, // VERIFY: base of the observation turret
} as const;

/** Minimum deck clearance in game units (mast ≈ 10.5 units). */
const BRIDGE_DECK_CLEARANCE = 12.6;

export const build: IslandBuilder = async (ctx) => {
  const data = await IslandData.load('au');
  return buildRealIsland(ctx, data, { decorate: decorateSydney, vegetation: { max: 2500, scale: 0.42 } });
};

function decorateSydney(data: IslandData, root: THREE.Group, ctx: IslandBuildContext): Decoration {
  const proj = data.projection;
  const at = (s: { lon: number; lat: number }): [number, number] => proj.toGame(s.lon, s.lat);
  const scaleAt = (s: { lon: number; lat: number }): number => proj.scaleAt(s.lon, s.lat);
  const ground = (x: number, z: number): number => Math.max(0.2, data.height(x, z));

  // City from OSM footprints (hero sites were excluded at bake time).
  const city = buildCity(data);
  root.add(city.group);

  root.add(operaHouse(at(SITES.opera), scaleAt(SITES.opera), ground));
  root.add(harbourBridge(at(SITES.bridge), scaleAt(SITES.bridge)));
  root.add(customsHouse(at(SITES.customs), scaleAt(SITES.customs), ground));
  root.add(sydneyTower(at(SITES.sydneyTower), scaleAt(SITES.sydneyTower), ground));
  root.add(fortDenison(at(SITES.denison), scaleAt(SITES.denison)));
  root.add(lunaParkGate(at(SITES.lunaPark), scaleAt(SITES.lunaPark), ground));
  root.add(hornbyLight(at(SITES.hornby), data));

  const { originX: ox, originZ: oz } = ctx;
  const [dx, dz] = at(SITES.denison);
  const [hx, hz] = at(SITES.heads);
  const [ix, iz] = at(SITES.innerHarbour);

  return {
    colliders: [circleCollider(ox + dx, oz + dz, 5.5)],
    sheltered: [{ x: ox + ix, z: oz + iz, radius: 230 }],
    spawn: spawnInCove(data, at(SITES.spawn), ox, oz),
    triggers: [
      {
        id: 'au:heads',
        x: ox + hx,
        z: oz + hz,
        radius: 45,
        message: '<strong>Through the Heads.</strong> Open Pacific ahead: the harbour tutorial is complete. Press <kbd>M</kbd> for the chart.',
      },
    ],
    plants: streetTrees(data),
  };
}

/** Start in open water in Sydney Cove, bow to the north (toward the harbour). */
function spawnInCove(data: IslandData, [x, z]: [number, number], ox: number, oz: number): { x: number; z: number; heading: number } {
  let pz = z;
  for (let i = 0; i < 40 && data.height(x, pz) > -1.2; i++) pz -= 1;
  return { x: ox + x, z: oz + pz, heading: 0 };
}

/** OSM-mapped trees (parks, streets): the Botanic Garden, the Domain, Barangaroo Reserve. */
function streetTrees(data: IslandData): Plant[] {
  const rng = seededRandom(1788);
  const out: Plant[] = [];
  for (const [x, z] of data.trees()) {
    const d = Math.hypot(x, z);
    // Thin with distance: every tree near the harbour, a sparse fringe beyond.
    if (d > 420 || (d > 220 && rng() > 0.35)) continue;
    const h = data.height(x, z);
    if (h < 0.3) continue;
    out.push({ species: rng() < 0.45 ? 'broadleaf' : 'roundTree', x, y: h - 0.1, z, scale: 0.32 + rng() * 0.16, rot: rng() * Math.PI * 2 });
    if (out.length >= 4500) break;
  }
  return out;
}

/** Place a group built in a local frame (forward = −z = north) at an island-local position and bearing. */
function place(g: THREE.Object3D, [x, z]: [number, number], y: number, bearingDeg: number, scale: THREE.Vector3Like | number = 1): THREE.Object3D {
  g.position.set(x, y, z);
  g.rotation.y = -bearingDeg * DEG;
  if (typeof scale === 'number') g.scale.setScalar(scale);
  else g.scale.set(scale.x, scale.y, scale.z);
  return g;
}

// ---------------------------------------------------------------------------
// Opera House
// ---------------------------------------------------------------------------


/**
 * Authored in "design units" around the podium centre (podium 21 × 31,
 * opening of the shells to the north), then scaled to the real footprint
 * (≈ 115 × 170 m) and height.
 */
function operaHouse(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const b = new Batch(400);
  const podiumH = 3.2;
  const podiumTone = shade('sand', 1.0, 'timber', 0.1);
  b.add(new THREE.BoxGeometry(21, podiumH + 2, 31), podiumTone, [0, podiumH / 2 - 1.4, 0], [0, 0, 0], 1, { ao: 2 });
  // Monumental steps on the city (south) side.
  for (let i = 0; i < 4; i++) b.add(new THREE.BoxGeometry(17, 0.8, 2.2), podiumTone, [0, 0.4 + i * 0.7, 17.5 - i * 1.6]);
  const top = podiumH - 0.4;
  const tile = shade('whitewash', 1);
  const tileAlt = shade('whitewash', 0.92, 'sand', 0.25);
  const tiles = { faceColor: (_x: number, _y: number, _z: number, f: number) => ((f >> 1) % 3 === 0 ? tileAlt : tile), jitter: 0.015, doubleSide: true } as const;
  // Two halls side by side (Concert Hall west, the larger); shells step down toward the south.
  const halls = [
    { dx: -5.2, shells: [[-12.5, 9.5, 7.5, 15.5], [-6.5, 8.5, 6.5, 12.5], [-1.5, 7.2, 5.5, 9.5]] },
    { dx: 5.2, shells: [[-10.5, 8.5, 6.8, 13], [-5, 7.6, 6, 10.5], [0, 6.6, 5, 8]] },
  ] as const;
  for (const hall of halls) {
    for (const [dz, w, d, h] of hall.shells) {
      b.add(shellGeometry(w, d, h), 'whitewash', [hall.dx, top, dz], [0, 0, 0], 1, tiles);
      b.add(glassWall(w * 0.92, h * 0.9, d), shade('glass', 0.75, 'timber', 0.2), [hall.dx, top, dz], [0, 0, 0], 1, { doubleSide: true, jitter: 0.08 });
    }
    // Smaller shell facing backwards to close each hall.
    b.add(shellGeometry(6.5, 4.5, 7), 'whitewash', [hall.dx, top, 8.5], [0, Math.PI, 0], 1, tiles);
  }
  // Restaurant shells on the south-west corner.
  b.add(shellGeometry(4.6, 3.5, 5.5), 'whitewash', [-7.5, top, 11.5], [0, 0.4, 0], 1, tiles);
  b.add(shellGeometry(3.6, 2.8, 4), 'whitewash', [-7.8, top, 14], [0, Math.PI + 0.4, 0], 1, tiles);

  const fh = (s * 170) / 31;
  // True height would flatten the shells into pillows next to the (stretched) Bridge;
  // keep them 0.8 of the plan scale so the sharp ridges read (≈ 1.2× real height).
  const fv = Math.max((s * HEIGHTS.operaShell) / (top + 15.5), fh * 0.8);
  return place(b.build('opera-house'), pos, ground(pos[0], pos[1]) - 0.3, SITES.opera.bearing, { x: fh, y: fv, z: fh });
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

/**
 * Through-arch with granite pylons, authored along −z (north) in design
 * units: pylon pairs 90 apart, deck at 14, arch crown at 32. Scaled so the
 * pylons sit 503 m apart and the deck clears the mast.
 */
function harbourBridge(pos: [number, number], s: number): THREE.Object3D {
  const b = new Batch(400);
  const zS = 40, zN = -40;
  const span = zS - zN;
  const deckY = 14;
  const steel = shade('rock', 0.85, 'ink', 0.15);
  const archY = (t: number, peak: number, foot: number): number => foot + (peak - foot) * (1 - (2 * t - 1) ** 2);
  const SEGS = 20;
  const P = (side: number, t: number, peak: number, foot: number): THREE.Vector3 => new THREE.Vector3(side, archY(t, peak, foot), zS - t * span);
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
      if (low > deckY + 1 && i < SEGS - 1) strut(b, new THREE.Vector3(side, low, zS - t1 * span), new THREE.Vector3(side, deckY, zS - t1 * span), 0.3, steel);
    }
  }
  for (let i = 2; i <= SEGS - 2; i += 2) strut(b, P(-4.5, i / SEGS, 32, 5), P(4.5, i / SEGS, 32, 5), 0.5, steel);
  // Deck with a darker roadway, running on over the approach spans.
  b.add(new THREE.BoxGeometry(11, 1.4, span + 60), steel, [0, deckY, 0]);
  b.add(new THREE.BoxGeometry(9, 0.2, span + 60), 'ink', [0, deckY + 0.8, 0]);
  // Approaches ramp down to the ground on both shores.
  for (const dir of [1, -1]) {
    const z0 = dir * (span / 2 + 30), len = 46, drop = deckY - 3;
    const ramp = new THREE.BoxGeometry(11, 1.4, Math.hypot(len, drop));
    ramp.rotateX(dir * Math.atan2(drop, len));
    b.add(ramp, steel, [0, deckY - drop / 2, z0 + (dir * len) / 2]);
  }
  // Approach piers under the deck beyond the pylons.
  for (const z of [zS + 16, zS + 26, zN - 16, zN - 26]) b.add(new THREE.BoxGeometry(8, deckY, 2), shade('sand', 0.9, 'rock', 0.35), [0, deckY / 2 - 0.5, z], [0, 0, 0], 1, { ao: 3 });
  // Granite pylons: tapered towers with a cap.
  const granite = shade('sand', 0.95, 'rock', 0.35);
  for (const z of [zS + 5, zN - 5]) {
    for (const side of [-5, 5]) {
      const g = new THREE.CylinderGeometry(2.6 * Math.SQRT2, 3.2 * Math.SQRT2, 30, 4);
      g.rotateY(Math.PI / 4);
      b.add(g, granite, [side, 11, z], [0, 0, 0], [1, 1, 1.25], { ao: 4 });
      b.add(new THREE.BoxGeometry(4.8, 1.4, 6.6), shade('sand', 0.95), [side, 26.5, z]);
    }
  }
  // Flags on the crown.
  addFlag(b, -1.5, 32.6, 0, 4, 'deepWater', 0.8);
  addFlag(b, 1.5, 32.6, 0, 4, 'roofRed', 0.8);

  const fh = (s * SITES.bridge.pylonSpanM) / (span + 10);
  const fv = Math.max(fh, BRIDGE_DECK_CLEARANCE / deckY, (s * HEIGHTS.bridgeDeck) / deckY);
  return place(b.build('harbour-bridge'), pos, 0, SITES.bridge.bearing, { x: fh, y: fv, z: fh });
}

// ---------------------------------------------------------------------------
// Circular Quay, CBD and the harbour
// ---------------------------------------------------------------------------

/** Customs House: sandstone, colonnaded front on Circular Quay, clock and flag. Built in metres. */
function customsHouse(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const b = new Batch(400);
  const W = 46, D = 28, H = HEIGHTS.customs; // VERIFY: footprint
  const stone = shade('sand', 0.95, 'timber', 0.15);
  const band = shade('sand', 0.62, 'ink', 0.15);
  // Body with window bands on the long (north/south) faces.
  b.add(new THREE.BoxGeometry(W, H, D), stone, [0, H / 2, 0], [0, 0, 0], 1, {
    ao: 4,
    faceColor: (_x, y, z) => (Math.abs(z) > D / 2 - 0.1 && y > 5 && y < H - 3 && Math.floor((y - 5) / 4.5) % 2 === 0 ? band : null),
  });
  // Cornice and attic.
  b.add(new THREE.BoxGeometry(W + 1.6, 1.4, D + 1.6), shade('sand', 1.02), [0, H + 0.2, 0]);
  b.add(new THREE.BoxGeometry(W - 6, 3, D - 6), stone, [0, H + 2.2, 0]);
  // Colonnade along the quay (north) front.
  for (let i = 0; i < 10; i++) b.add(new THREE.CylinderGeometry(0.7, 0.8, 12, 6), shade('sand', 1.04), [-18 + i * 4, 6, -D / 2 - 1.6]);
  b.add(new THREE.BoxGeometry(W - 4, 1.6, 4), stone, [0, 12.6, -D / 2 - 1.6]);
  // Clock face over the entrance and a flag on the roof.
  b.add(new THREE.CylinderGeometry(2, 2, 0.6, 12), 'whitewash', [0, H - 1, -D / 2 - 0.3], [Math.PI / 2, 0, 0]);
  addFlag(b, 0, H + 3.7, 0, 8, 'deepWater', 2.2);
  return place(b.build('customs-house'), pos, ground(pos[0], pos[1]) - 0.3, SITES.customs.bearing - 90, s);
}

/** Sydney Tower: slender shaft, cable-stay cage, golden turret and spire. Built in metres. */
function sydneyTower(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const b = new Batch(400);
  const H = HEIGHTS.sydneyTower, T = HEIGHTS.sydneyTowerTurret;
  const shaft = shade('rock', 1.05, 'whitewash', 0.3);
  // The tower stands on the Westfield podium (in the OSM buildings), so start a little above ground.
  b.add(new THREE.CylinderGeometry(3.6, 4.6, T + 10, 10), shaft, [0, (T + 10) / 2, 0]);
  // Cable stays: a hyperboloid cage around the shaft.
  for (let i = 0; i < 14; i++) {
    const a0 = (i / 14) * Math.PI * 2;
    const a1 = a0 + 0.9;
    strut(b, new THREE.Vector3(Math.cos(a0) * 15, 30, Math.sin(a0) * 15), new THREE.Vector3(Math.cos(a1) * 7, T - 2, Math.sin(a1) * 7), 0.9, shaft);
  }
  // Turret: stacked drums, the "golden basket".
  const gold = shade('sand', 1.0, 'timber', 0.45);
  const glass = shade('glass', 0.7, 'ink', 0.2);
  b.add(new THREE.CylinderGeometry(19, 15, 7, 16), gold, [0, T + 3.5, 0]);
  b.add(new THREE.CylinderGeometry(19.5, 19.5, 6, 16), glass, [0, T + 10, 0]);
  b.add(new THREE.CylinderGeometry(19, 19.5, 4, 16), gold, [0, T + 15, 0]);
  b.add(new THREE.CylinderGeometry(17.5, 19, 5, 16), glass, [0, T + 19.5, 0]);
  b.add(new THREE.CylinderGeometry(12, 17.5, 5, 16), gold, [0, T + 24.5, 0]);
  // Spire.
  b.add(new THREE.CylinderGeometry(0.8, 2.2, H - T - 27, 6), shaft, [0, T + 27 + (H - T - 27) / 2, 0]);
  return place(b.build('sydney-tower'), pos, ground(pos[0], pos[1]), 0, s);
}

/** Fort Denison: Martello tower and barracks on a sandstone island. Built in metres. */
function fortDenison(pos: [number, number], s: number): THREE.Object3D {
  const b = new Batch(400);
  const stone = shade('sand', 0.88, 'timber', 0.2);
  // Sea wall around the island (the islet itself may be under a few cells of terrain).
  b.add(new THREE.BoxGeometry(27, 10, 80), shade('sand', 0.8, 'rock', 0.3), [0, 0, 0], [0, 0, 0], 1, { ao: 6 });
  // Martello tower at the north-east end, barracks along the island.
  b.add(new THREE.CylinderGeometry(9.5, 11, 14, 14), stone, [0, 12, -24], [0, 0, 0], 1, { ao: 4 });
  b.add(new THREE.CylinderGeometry(10, 10, 1.4, 14), shade('sand', 0.98), [0, 19.5, -24]);
  b.add(new THREE.BoxGeometry(14, 7, 34), stone, [0, 8.5, 6], [0, 0, 0], 1, { ao: 3 });
  b.add(new THREE.BoxGeometry(15, 1, 35), shade('rock', 0.75), [0, 12.5, 6]);
  addFlag(b, 0, 20, -24, 9, 'deepWater', 2.4);
  // Seaward rocks.
  const rng = seededRandom(1857);
  for (let i = 0; i < 8; i++) addRock(b, (rng() - 0.5) * 30, -3, (rng() - 0.5) * 84, 3 + rng() * 3, rng, 'rock');
  return place(b.build('fort-denison'), pos, 0, SITES.denison.bearing, s); // VERIFY: Martello tower at the north-east end
}

/**
 * A fairground gateway in the spirit of Luna Park: twin striped art-deco
 * towers and a sunburst arch. Deliberately generic: no face, no lettering.
 */
function lunaParkGate(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const b = new Batch(400);
  const stripes = ['whitewash', 'roofRed', 'sand', 'glass'] as const;
  for (const side of [-1, 1]) {
    const x = side * 14;
    for (let i = 0; i < 6; i++) {
      const w = 6 - i * 0.5;
      b.add(new THREE.BoxGeometry(w, 5, w), stripes[i % stripes.length]!, [x, 2.5 + i * 5, 0], [0, 0, 0], 1, { ao: i === 0 ? 3 : 0 });
    }
    b.add(new THREE.ConeGeometry(2.2, 6, 4), 'roofRed', [x, 33, 0], [0, Math.PI / 4, 0]);
  }
  // Sunburst arch between the towers.
  const rays = 11;
  for (let i = 0; i < rays; i++) {
    const a = Math.PI * (i / (rays - 1));
    const g = new THREE.BoxGeometry(1.6, 13, 1.2);
    g.translate(0, 6.5, 0);
    b.add(g, i % 2 === 0 ? 'roofRed' : 'sand', [0, 9, 0.2], [0, 0, a - Math.PI / 2]);
  }
  b.add(new THREE.TorusGeometry(11, 1.1, 6, 18, Math.PI), 'whitewash', [0, 9, 0]);
  b.add(new THREE.BoxGeometry(22, 9, 2), shade('whitewash', 0.95), [0, 4.5, 1.2]);
  return place(b.build('luna-gate'), pos, ground(pos[0], pos[1]) - 0.2, SITES.lunaPark.bearing, s);
}

/**
 * Hornby Lighthouse on South Head. The Heads lie in the compressed outer
 * zone of the lens, so it keeps a fixed, readable game size there.
 */
function hornbyLight(pos: [number, number], data: IslandData): THREE.Object3D {
  const b = new Batch(400);
  for (let i = 0; i < 5; i++) {
    const r0 = 1.9 - i * 0.18, r1 = 1.9 - (i + 1) * 0.18;
    b.add(new THREE.CylinderGeometry(r1, r0, 2.4, 10), i % 2 === 0 ? 'whitewash' : 'roofRed', [0, 1.2 + i * 2.4, 0], [0, 0, 0], 1, { ao: i === 0 ? 2 : 0 });
  }
  b.add(new THREE.CylinderGeometry(1.15, 1.15, 1.5, 10), 'glass', [0, 12.75, 0]);
  b.add(new THREE.ConeGeometry(1.5, 1.6, 10), 'roofRed', [0, 14.3, 0]);
  b.add(new THREE.CylinderGeometry(2.6, 2.8, 1.4, 10), shade('sand', 0.9), [0, -0.2, 0]);
  return place(b.build('hornby-light'), pos, Math.max(0.5, data.height(pos[0], pos[1])) - 0.4, 0, 0.6);
}

// ---------------------------------------------------------------------------
// Shell geometry (shared by the Opera House)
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
function shellGeometry(width: number, depth: number, h: number, subdiv = 6, crease = 0.26): THREE.BufferGeometry {
  const T = new THREE.Vector3(0, h, -depth * 0.32);
  const L = new THREE.Vector3(-width / 2, 0, 0);
  const R = new THREE.Vector3(width / 2, 0, 0);
  const B = new THREE.Vector3(0, 0, depth);
  const C = circumcentre(T, L, R, B);
  const radius = C.distanceTo(T);
  const onSphere = (p: THREE.Vector3): THREE.Vector3 => p.clone().sub(C).setLength(radius).add(C);
  const pos: number[] = [];
  const patch = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, sideIsA: boolean): void => {
    const P = (i: number, j: number): THREE.Vector3 => {
      const u = i / subdiv, v = j / subdiv;
      const q = onSphere(a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v));
      // Crease: lift the spine (the B–T edge shared by both halves) so the two
      // lobes meet at a sharp ridge instead of one smooth dome.
      const wSide = sideIsA ? 1 - u - v : v;
      const wTop = sideIsA ? v : 1 - u - v;
      const lift = crease * h * (1 - wSide) * Math.sin(Math.PI * Math.min(1, wTop * 1.15));
      return q.add(q.clone().sub(C).setLength(lift));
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
  patch(L, B, T, true);
  patch(T, B, R, false);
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

