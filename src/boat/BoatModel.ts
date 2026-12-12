/**
 * Procedural low-poly sailing boat. Purely visual: it reads boat state and
 * wind, never writes physics. Local frame: bow toward -z, starboard +x,
 * waterline at y = 0.
 */
import * as THREE from 'three';
import { clamp, damp, DEG } from '../core/math';
import { flatMaterial } from '../kit/materials';

/** Hull stations from bow to stern: [z, half-beam, draft, sheer height]. */
const STATIONS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-3.7, 0.0, 0.35, 1.2],
  [-2.7, 0.72, 0.62, 0.98],
  [-1.2, 1.12, 0.76, 0.86],
  [0.6, 1.2, 0.74, 0.82],
  [2.2, 1.08, 0.62, 0.86],
  [3.4, 0.84, 0.42, 0.94],
];
const DECK_DROP = 0.14;
/** Height of the painted top strake below the gunwale. */
const STRAKE = 0.16;
const MAST_Z = -0.9;
const MAST_HEIGHT = 7.6;
const BOOM_HEIGHT = 1.45;
const BOOM_LENGTH = 3.9;
const SAIL_ROWS = 6;
const SAIL_COLS = 4;

/** Cross-section outline (x, y) for a station: gunwale → strake → bilge → keel → bilge → strake → gunwale. */
function section(w: number, d: number, sheer: number): Array<[number, number]> {
  return [
    [-w, sheer],
    [-w * 0.995, sheer - STRAKE],
    [-w * 0.96, sheer * 0.2],
    [-w * 0.62, -d * 0.7],
    [0, -d],
    [w * 0.62, -d * 0.7],
    [w * 0.96, sheer * 0.2],
    [w * 0.995, sheer - STRAKE],
    [w, sheer],
  ];
}

/** Indices of section bands painted in the accent colour (the top strake). */
const STRAKE_BANDS = new Set([0, 7]);

/** Hull geometry with two material groups: 0 = planking, 1 = painted strake. */
function buildHull(): THREE.BufferGeometry {
  const hull: number[] = [];
  const strake: number[] = [];
  let pos = hull;
  const tri = (a: number[], b: number[], c: number[]): void => {
    pos.push(...a, ...b, ...c);
  };
  for (let s = 0; s < STATIONS.length - 1; s++) {
    const [z0, w0, d0, h0] = STATIONS[s]!;
    const [z1, w1, d1, h1] = STATIONS[s + 1]!;
    const a = section(w0, d0, h0);
    const b = section(w1, d1, h1);
    for (let i = 0; i < a.length - 1; i++) {
      pos = STRAKE_BANDS.has(i) ? strake : hull;
      const p00 = [a[i]![0], a[i]![1], z0];
      const p01 = [a[i + 1]![0], a[i + 1]![1], z0];
      const p10 = [b[i]![0], b[i]![1], z1];
      const p11 = [b[i + 1]![0], b[i + 1]![1], z1];
      tri(p00, p10, p01);
      tri(p01, p10, p11);
    }
  }
  // Transom.
  const [zt, wt, dt, ht] = STATIONS[STATIONS.length - 1]!;
  const t = section(wt, dt, ht);
  pos = hull;
  for (let i = 1; i < t.length - 1; i++) tri([t[0]![0], t[0]![1], zt], [t[i]![0], t[i]![1], zt], [t[i + 1]![0], t[i + 1]![1], zt]);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...hull, ...strake], 3));
  g.addGroup(0, hull.length / 3, 0);
  g.addGroup(hull.length / 3, strake.length / 3, 1);
  g.computeVertexNormals();
  return g;
}

function buildDeck(): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let s = 0; s < STATIONS.length - 1; s++) {
    const [z0, w0, , h0] = STATIONS[s]!;
    const [z1, w1, , h1] = STATIONS[s + 1]!;
    const y0 = h0 - DECK_DROP;
    const y1 = h1 - DECK_DROP;
    const a = [-w0 * 0.93, y0, z0], b = [w0 * 0.93, y0, z0];
    const c = [-w1 * 0.93, y1, z1], d = [w1 * 0.93, y1, z1];
    pos.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Mainsail as a small grid so it can billow. Boom-local: luff along y at z=0, foot along +z. */
function buildSail(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const height = MAST_HEIGHT - BOOM_HEIGHT - 0.4;
  for (let r = 0; r <= SAIL_ROWS; r++) {
    const v = r / SAIL_ROWS;
    for (let c = 0; c <= SAIL_COLS; c++) {
      const u = c / SAIL_COLS;
      // Triangle: foot is full boom length, head narrows to a point at the top.
      pos.push(0, v * height, u * BOOM_LENGTH * (1 - v) * 0.98);
    }
  }
  const row = SAIL_COLS + 1;
  for (let r = 0; r < SAIL_ROWS; r++) {
    for (let c = 0; c < SAIL_COLS; c++) {
      const i = r * row + c;
      idx.push(i, i + row, i + 1, i + 1, i + row, i + row + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // Flat shading needs non-indexed geometry for per-face normals.
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

export class BoatModel {
  readonly root = new THREE.Group();
  /** Rolls and pitches with the waves; child of root (which only yaws). */
  readonly body = new THREE.Group();
  private readonly boomPivot = new THREE.Group();
  private readonly sail: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly sailRest: Float32Array;
  private readonly pennant: THREE.Mesh;
  private boomAngle = 0;
  private belly = 0;
  private time = 0;

  constructor() {
    this.root.name = 'boat';
    this.root.rotation.order = 'YXZ';
    this.body.rotation.order = 'YXZ';
    this.root.add(this.body);

    const hull = new THREE.Mesh(buildHull(), [flatMaterial('hull', { doubleSide: true }), flatMaterial('accent', { doubleSide: true })]);
    hull.name = 'hull';
    const deck = new THREE.Mesh(buildDeck(), flatMaterial('deck'));
    this.body.add(hull, deck);

    // Cabin / seat block and tiller.
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.45, 1.4), flatMaterial('hullDark'));
    cabin.position.set(0, 0.85, 0.3);
    const tiller = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.2), flatMaterial('hullDark'));
    tiller.position.set(0, 1.0, 3.0);
    this.body.add(cabin, tiller);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, MAST_HEIGHT, 6), flatMaterial('hullDark'));
    mast.position.set(0, MAST_HEIGHT / 2 + 0.5, MAST_Z);
    this.body.add(mast);

    this.boomPivot.position.set(0, BOOM_HEIGHT, MAST_Z);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, BOOM_LENGTH, 5), flatMaterial('hullDark'));
    boom.rotation.x = Math.PI / 2;
    boom.position.z = BOOM_LENGTH / 2;
    this.boomPivot.add(boom);

    const sailGeo = buildSail();
    this.sailRest = Float32Array.from(sailGeo.getAttribute('position').array);
    this.sail = new THREE.Mesh(sailGeo, flatMaterial('sail', { doubleSide: true }));
    this.sail.position.y = 0.08;
    this.boomPivot.add(this.sail);
    this.body.add(this.boomPivot);

    // Forestay line for silhouette.
    const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 3), flatMaterial('rope'));
    const top = new THREE.Vector3(0, MAST_HEIGHT + 0.3, MAST_Z);
    const bow = new THREE.Vector3(0, 1.15, -3.6);
    stay.position.copy(top).add(bow).multiplyScalar(0.5);
    stay.scale.y = top.distanceTo(bow);
    stay.lookAt(bow);
    stay.rotateX(Math.PI / 2);
    this.body.add(stay);

    // Masthead pennant: points downwind, the player's most direct wind cue.
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.18, 0, 0, -0.18, 0, 0, 0, 1.3], 3));
    pg.computeVertexNormals();
    this.pennant = new THREE.Mesh(pg, flatMaterial('accent', { doubleSide: true }));
    this.pennant.position.set(0, MAST_HEIGHT + 0.55, MAST_Z);
    this.body.add(this.pennant);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
  }

  /**
   * @param twa signed true wind angle (radians, + = wind over starboard)
   * @param sail sail setting 0–1
   * @param efficiency polar efficiency 0–1 at the current angle
   * @param windStrength normalised wind strength
   * @param heading boat heading (for the world-space pennant)
   * @param windFrom wind "from" bearing
   */
  animate(dt: number, twa: number, sail: number, efficiency: number, windStrength: number, heading: number, windFrom: number): void {
    this.time += dt;
    const side = twa >= 0 ? 1 : -1;
    const absTwa = Math.abs(twa);

    // Boom swings to leeward; wider as we bear away from the wind.
    const target = -side * clamp((absTwa - 25 * DEG) * 0.55, 4 * DEG, 80 * DEG);
    this.boomAngle = damp(this.boomAngle, target, 2.2, dt);
    this.boomPivot.rotation.y = this.boomAngle;

    // Sail hoist (scale from boom) and billow.
    this.sail.scale.y = 0.06 + 0.94 * sail;
    this.sail.visible = sail > 0.01;
    const filled = efficiency > 0.2;
    this.belly = damp(this.belly, filled ? 0.55 * windStrength * efficiency : 0.12, 3, dt);
    const luff = filled ? 0 : 0.18 * Math.sin(this.time * 22);
    const posAttr = this.sail.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const y = this.sailRest[i + 1]!;
      const z = this.sailRest[i + 2]!;
      const u = z / BOOM_LENGTH; // 0 at the luff, 1 at the leech
      const v = y / (MAST_HEIGHT - BOOM_HEIGHT);
      const shape = Math.sin(Math.PI * clamp(u / Math.max(1 - v, 0.05), 0, 1)) * (1 - v * 0.6);
      arr[i] = -side * (this.belly * shape) + luff * shape * Math.sin(this.time * 9 + u * 6);
    }
    posAttr.needsUpdate = true;
    this.sail.geometry.computeVertexNormals();

    // Pennant streams downwind in world space, converted to the boat frame.
    const downwind = windFrom + Math.PI;
    this.pennant.rotation.y = -(downwind - heading) + Math.PI;
    this.pennant.rotation.z = Math.sin(this.time * 14) * 0.25;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
