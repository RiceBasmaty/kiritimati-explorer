/**
 * Sydney Harbour (Port Jackson) from real data, at 1:1.
 *
 * Terrain, coastline, parks, OSM building footprints and street trees are
 * baked by tools/geo (public/world/au/) and streamed by the tile pyramid.
 * This module adds the hand-modelled hero landmarks at their real positions
 * and real sizes, the spawn in Sydney Cove, the sheltered inner harbour and
 * the tutorial goal at the Heads.
 *
 * The port zone is 1:1 (1 game metre = 1 real metre), so nothing is
 * stretched: the Bridge deck stands 49 m over the water and the boat's mast
 * (≈ 10.5 m) passes under it with a wide margin, as a real yacht does.
 */
import * as THREE from 'three';
import { DEG, seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { buildOperaHouse } from '../buildings/landmarks/operaHouse';
import { KitCity, loadKitOperaHouse, loadSydneyKit } from '../buildings/kitRuntime';
import { showLoadingProgress } from '../ui/loadingProgress';
import type { SydneyKit } from '../vendor/sydney/sydney-kit';
import { addFlag, addRock } from '../kit/props';
import { shade } from '../style/palette';
import { circleCollider } from '../world/colliders';
import { PlaceData } from '../world/placeData';
import { buildRealIsland, type Decoration } from './real';
import type { IslandBuilder, IslandBuildContext } from './types';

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
  hornby: 9, // VERIFY: Hornby Lighthouse tower height
} as const;

/** Phones and small screens get shorter kit detail distances. */
const MOBILE = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600);

export const build: IslandBuilder = async (ctx) => {
  // The Sydney building kit (src/vendor/sydney) draws the city and the three big landmarks.
  // If it cannot load, the generic extruded city and the hand-built landmarks stand in.
  const [data, kit] = await Promise.all([
    PlaceData.load('au'),
    loadSydneyKit(showLoadingProgress).catch((e: unknown) => {
      console.warn('[au] building kit unavailable: generic city', e);
      return null;
    }),
  ]);
  const opera = kit ? await loadKitOperaHouse().catch(() => null) : null;
  const city = kit ? new KitCity(kit, { height: (x, z) => data.height(x, z), mobile: MOBILE }) : null;
  return buildRealIsland(ctx, data, { decorate: (d, root, c) => decorateSydney(d, root, c, kit, opera), ...(city ? { city } : {}) });
};

function decorateSydney(data: PlaceData, root: THREE.Group, ctx: IslandBuildContext, kit: SydneyKit | null, kitOpera: THREE.Group | null): Decoration {
  const at = (s: { lon: number; lat: number }): [number, number] => data.local(s.lon, s.lat);
  const scaleAt = (s: { lon: number; lat: number }): number => data.scaleAt(...at(s));
  const ground = (x: number, z: number): number => Math.max(0.2, data.height(x, z));

  root.add(kitOpera ? kitOperaHouse(kitOpera, at(SITES.opera), scaleAt(SITES.opera)) : operaHouse(at(SITES.opera), scaleAt(SITES.opera), ground));
  root.add(kit ? kitBridge(kit, at(SITES.bridge), scaleAt(SITES.bridge)) : harbourBridge(at(SITES.bridge), scaleAt(SITES.bridge)));
  root.add(customsHouse(at(SITES.customs), scaleAt(SITES.customs), ground));
  root.add(kit ? kitSydneyTower(kit, at(SITES.sydneyTower), scaleAt(SITES.sydneyTower), ground) : sydneyTower(at(SITES.sydneyTower), scaleAt(SITES.sydneyTower), ground));
  root.add(fortDenison(at(SITES.denison), scaleAt(SITES.denison)));
  root.add(lunaParkGate(at(SITES.lunaPark), scaleAt(SITES.lunaPark), ground));
  root.add(hornbyLight(at(SITES.hornby), scaleAt(SITES.hornby), ground));

  const { originX: ox, originZ: oz } = ctx;
  const [dx, dz] = at(SITES.denison);
  const [hx, hz] = at(SITES.heads);
  const [ix, iz] = at(SITES.innerHarbour);

  return {
    // Fort Denison: 82 × 27 m islet with its sea wall.
    colliders: [circleCollider(ox + dx, oz + dz, 42)],
    sheltered: [{ x: ox + ix, z: oz + iz, radius: 2000 }],
    spawn: spawnInCove(data, at(SITES.spawn), ox, oz),
    triggers: [
      {
        id: 'au:heads',
        x: ox + hx,
        z: oz + hz,
        radius: 400,
        message: '<strong>Through the Heads.</strong> Open Pacific ahead: the harbour tutorial is complete. Press <kbd>M</kbd> for the chart.',
      },
    ],
  };
}

/** Start in open water in Sydney Cove, bow to the north (toward the harbour). */
function spawnInCove(data: PlaceData, [x, z]: [number, number], ox: number, oz: number): { x: number; z: number; heading: number } {
  let pz = z;
  for (let i = 0; i < 300 && data.height(x, pz) > -1.5; i++) pz -= 1;
  return { x: ox + x, z: oz + pz, heading: 0 };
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
 * The landmark model (src/buildings/landmarks/operaHouse.ts, made in Blender)
 * is authored at real size with its footprint centred on the origin.
 */
function operaHouse(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const { group } = buildOperaHouse();
  const g = new THREE.Group();
  g.name = 'opera-house';
  g.add(group);
  return place(g, pos, ground(pos[0], pos[1]) - 0.3, SITES.opera.bearing, s);
}

// ---------------------------------------------------------------------------
// Kit landmarks (Sydney building kit), scaled from kit units to real metres
// ---------------------------------------------------------------------------

/** Kit models stand on kit water at y = −0.35 with +Z to the north. */
const KIT_WATER = -0.35;

/** Opera House: the kit's quay is 14.3 × 20 kit units; the real podium and broadwalk about 125 × 183 m. */
const KIT_OPERA = { scale: 9, stretch: 1.12 }; // shells ≈ 68 m over the water. VERIFY against the 67 m height
/** Harbour Bridge: kit pylons stand 43.4 units apart, the real ones 503 m. */
const KIT_BRIDGE = { scale: SITES.bridge.pylonSpanM / 43.4, stretch: 1.06 }; // deck underside ≈ 49 m
/** Sydney Tower: 21.8 kit units tall, 309 m real. */
const KIT_TOWER = { scale: HEIGHTS.sydneyTower / 21.8 };

function keepShared(o: THREE.Object3D): THREE.Object3D {
  // Island disposal frees geometry; kit parts are shared by every copy.
  o.traverse((m) => {
    if (m instanceof THREE.Mesh) m.userData['sharedGeometry'] = true;
  });
  return o;
}

function kitOperaHouse(model: THREE.Group, pos: [number, number], s: number): THREE.Object3D {
  model.rotation.y = Math.PI; // kit north (+Z) → local north (−Z)
  model.scale.set(KIT_OPERA.scale, KIT_OPERA.scale * KIT_OPERA.stretch, KIT_OPERA.scale);
  model.position.y = -KIT_WATER * KIT_OPERA.scale * KIT_OPERA.stretch;
  const g = new THREE.Group();
  g.name = 'opera-house';
  g.add(model);
  return place(g, pos, 0, SITES.opera.bearing, s);
}

function kitBridge(kit: SydneyKit, pos: [number, number], s: number): THREE.Object3D {
  const body = keepShared(kit.build([{ type: 'bridge', at: [0, 0, 0], turn: 0, palette: 'steel', scale: KIT_BRIDGE.scale, stretch: KIT_BRIDGE.stretch }]));
  body.rotation.y = Math.PI / 2; // kit deck runs along +X (to the north) → local −Z
  body.position.y = (-0.4 - KIT_WATER) * KIT_BRIDGE.scale;
  const g = new THREE.Group();
  g.name = 'harbour-bridge';
  g.add(body);
  return place(g, pos, 0, SITES.bridge.bearing, s);
}

function kitSydneyTower(kit: SydneyKit, pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const g = keepShared(kit.build([{ type: 'skytower', at: [0, 0, 0], turn: 180, palette: 'gold', scale: KIT_TOWER.scale }]));
  g.name = 'sydney-tower';
  return place(g, pos, ground(pos[0], pos[1]), 0, s);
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
 * pylons sit 503 m apart and the deck stands at its real 49 m.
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
  const fv = (s * HEIGHTS.bridgeDeck) / deckY;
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

/** Hornby Lighthouse on South Head: red-and-white banded tower, built in design units and scaled to its real height. */
function hornbyLight(pos: [number, number], s: number, ground: (x: number, z: number) => number): THREE.Object3D {
  const b = new Batch(400);
  for (let i = 0; i < 5; i++) {
    const r0 = 1.9 - i * 0.18, r1 = 1.9 - (i + 1) * 0.18;
    b.add(new THREE.CylinderGeometry(r1, r0, 2.4, 10), i % 2 === 0 ? 'whitewash' : 'roofRed', [0, 1.2 + i * 2.4, 0], [0, 0, 0], 1, { ao: i === 0 ? 2 : 0 });
  }
  b.add(new THREE.CylinderGeometry(1.15, 1.15, 1.5, 10), 'glass', [0, 12.75, 0]);
  b.add(new THREE.ConeGeometry(1.5, 1.6, 10), 'roofRed', [0, 14.3, 0]);
  b.add(new THREE.CylinderGeometry(2.6, 2.8, 1.4, 10), shade('sand', 0.9), [0, -0.2, 0]);
  return place(b.build('hornby-light'), pos, ground(pos[0], pos[1]) - 0.4, 0, (s * HEIGHTS.hornby) / 15.1);
}
