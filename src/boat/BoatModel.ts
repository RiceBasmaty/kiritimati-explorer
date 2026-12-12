/**
 * Procedural low-poly sailing boat (built vertex by vertex, painted from the
 * palette). Purely visual: reads boat state and wind, never writes physics.
 * Local frame: bow toward -z, starboard +x, waterline at y = 0.
 */
import * as THREE from 'three';
import { clamp, damp, DEG } from '../core/math';
import { clothMaterial, paint, paintedMesh, stylisedDoubleMaterial } from '../style/materials';
import { shade } from '../style/palette';

/** Visual scale so the boat reads against the landmarks (physics radius matches in config). */
export const BOAT_VISUAL_SCALE = 1.35;

/** Hull stations from bow to stern: [z, half-beam, draft, sheer height]. */
export const STATIONS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-3.8, 0.0, 0.3, 1.3],
  [-3.2, 0.42, 0.5, 1.12],
  [-2.3, 0.84, 0.66, 0.98],
  [-1.0, 1.13, 0.76, 0.88],
  [0.6, 1.2, 0.75, 0.84],
  [2.1, 1.1, 0.64, 0.87],
  [3.4, 0.86, 0.44, 0.96],
];
/** Planking: fractions from the gunwale (0) down to the keel (1) for each strake edge. */
const STRAKES = [0, 0.06, 0.2, 0.34, 0.48, 0.62, 0.76, 0.88, 1];
const DECK_DROP = 0.14;
const MAST_Z = -0.9;
export const MAST_HEIGHT = 7.8;
const BOOM_HEIGHT = 1.5;
const BOOM_LENGTH = 4.1;
const SAIL_ROWS = 8;
const SAIL_COLS = 5;

/** Point on a station's cross-section at fraction t (0 gunwale → 1 keel), side ±1. */
function sectionPoint(w: number, d: number, sheer: number, t: number, side: number): [number, number] {
  // Rounded bilge: a superellipse from the gunwale down to the keel.
  const a = t * Math.PI * 0.5;
  const x = Math.cos(a) ** 0.55 * w * side;
  const y = sheer - (sheer + d) * Math.sin(a) ** 1.2;
  return [x, y];
}

function buildHull(): THREE.BufferGeometry {
  const pos: number[] = [];
  const faceStrake: number[] = [];
  for (let s = 0; s < STATIONS.length - 1; s++) {
    const [z0, w0, d0, h0] = STATIONS[s]!;
    const [z1, w1, d1, h1] = STATIONS[s + 1]!;
    for (const side of [-1, 1]) {
      for (let k = 0; k < STRAKES.length - 1; k++) {
        const [ax, ay] = sectionPoint(w0, d0, h0, STRAKES[k]!, side);
        const [bx, by] = sectionPoint(w0, d0, h0, STRAKES[k + 1]!, side);
        const [cx, cy] = sectionPoint(w1, d1, h1, STRAKES[k]!, side);
        const [dx, dy] = sectionPoint(w1, d1, h1, STRAKES[k + 1]!, side);
        const quad = side > 0 ? [ax, ay, z0, bx, by, z0, cx, cy, z1, cx, cy, z1, bx, by, z0, dx, dy, z1] : [ax, ay, z0, cx, cy, z1, bx, by, z0, bx, by, z0, cx, cy, z1, dx, dy, z1];
        pos.push(...quad);
        faceStrake.push(k, k);
      }
    }
  }
  // Transom.
  const [zt, wt, dt, ht] = STATIONS[STATIONS.length - 1]!;
  for (let k = 0; k < STRAKES.length - 1; k++) {
    const [ax, ay] = sectionPoint(wt, dt, ht, STRAKES[k]!, -1);
    const [bx, by] = sectionPoint(wt, dt, ht, STRAKES[k + 1]!, -1);
    pos.push(ax, ay, zt, -bx, by, zt, bx, by, zt, ax, ay, zt, -ax, ay, zt, -bx, by, zt);
    faceStrake.push(-1, -1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const rail = shade('timber', 0.55);
  const plankA = shade('timber', 1.0);
  const plankB = shade('timber', 0.86);
  const boot = shade('whitewash', 0.95);
  const bottom = shade('roofRed', 0.85);
  const painted = paint(g, 'timber', {
    jitter: 0.03,
    faceColor: (_x, cy, _z, f) => {
      const k = faceStrake[f] ?? 0;
      if (k === -1) return plankB;
      if (k === 0) return rail;
      if (cy < -0.05) return bottom;
      if (cy < 0.12) return boot;
      return k % 2 === 0 ? plankA : plankB;
    },
  });
  g.dispose();
  return painted;
}

function buildDeck(): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let s = 0; s < STATIONS.length - 1; s++) {
    const [z0, w0, , h0] = STATIONS[s]!;
    const [z1, w1, , h1] = STATIONS[s + 1]!;
    const y0 = h0 - DECK_DROP, y1 = h1 - DECK_DROP;
    pos.push(-w0 * 0.93, y0, z0, -w1 * 0.93, y1, z1, w0 * 0.93, y0, z0, w0 * 0.93, y0, z0, -w1 * 0.93, y1, z1, w1 * 0.93, y1, z1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Mainsail grid in boom space: luff along y at z = 0, foot along +z. */
function buildSail(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const height = MAST_HEIGHT - BOOM_HEIGHT - 0.3;
  for (let r = 0; r <= SAIL_ROWS; r++) {
    const v = r / SAIL_ROWS;
    for (let c = 0; c <= SAIL_COLS; c++) {
      const u = c / SAIL_COLS;
      // Slight roach: the leech curves out a little.
      const chord = BOOM_LENGTH * (1 - v) * 0.98 + Math.sin(v * Math.PI) * 0.35;
      pos.push(0, v * height, u * chord);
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
  const seam = shade('whitewash', 0.9, 'sand', 0.3);
  const cloth = shade('whitewash', 1.02);
  const painted = paint(g, 'whitewash', {
    jitter: 0.01,
    // Horizontal cloth panels with darker seams, like a real cross-cut sail.
    faceColor: (_x, cy) => (Math.floor(cy / ((MAST_HEIGHT - BOOM_HEIGHT) / SAIL_ROWS)) % 2 === 0 ? cloth : seam),
  });
  g.dispose();
  return painted;
}

function buildPennant(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.9, 0.22, 5, 1);
  g.rotateY(-Math.PI / 2); // lie along +z
  g.translate(0, 0, 0.45);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 - p.getZ(i) / 0.98)); // taper
  return paint(g, 'roofRed', { jitter: 0, sway: (_t, _x, _y, z) => (z / 0.9) * 0.6, swayFrequency: 6 });
}

export class BoatModel {
  readonly root = new THREE.Group();
  /** Rolls and pitches with the waves; child of root (which only yaws). */
  readonly body = new THREE.Group();
  private readonly boomPivot = new THREE.Group();
  private readonly sail: THREE.Mesh;
  private readonly sailRest: Float32Array;
  private readonly pennant: THREE.Mesh;
  private boomAngle = 0;
  private belly = 0;
  private time = 0;

  constructor() {
    this.root.name = 'boat';
    this.root.rotation.order = 'YXZ';
    this.body.rotation.order = 'YXZ';
    this.body.scale.setScalar(BOAT_VISUAL_SCALE);
    this.root.add(this.body);

    const hull = new THREE.Mesh(buildHull(), stylisedDoubleMaterial);
    const deck = paintedMesh(buildDeck(), shade('timber', 1.12, 'sand', 0.35), { jitter: 0.05 });
    const cabin = paintedMesh(new THREE.BoxGeometry(1.3, 0.5, 1.5), 'whitewash', { ao: 0.4 });
    cabin.position.set(0, 0.9, 0.4);
    const roof = paintedMesh(new THREE.BoxGeometry(1.45, 0.1, 1.65), shade('timber', 1.05, 'sand', 0.25));
    roof.position.set(0, 1.18, 0.4);
    const tiller = paintedMesh(new THREE.BoxGeometry(0.1, 0.1, 1.2), shade('timber', 0.6));
    tiller.position.set(0, 1.05, 3.0);
    const mast = paintedMesh(new THREE.CylinderGeometry(0.07, 0.11, MAST_HEIGHT, 6), shade('timber', 0.8));
    mast.position.set(0, MAST_HEIGHT / 2 + 0.5, MAST_Z);
    this.body.add(hull, deck, cabin, roof, tiller, mast);

    this.boomPivot.position.set(0, BOOM_HEIGHT, MAST_Z);
    const boom = paintedMesh(new THREE.CylinderGeometry(0.06, 0.07, BOOM_LENGTH, 5), shade('timber', 0.8));
    boom.rotation.x = Math.PI / 2;
    boom.position.z = BOOM_LENGTH / 2;
    this.boomPivot.add(boom);

    const sailGeo = buildSail();
    this.sailRest = Float32Array.from(sailGeo.getAttribute('position').array);
    this.sail = new THREE.Mesh(sailGeo, clothMaterial);
    this.sail.position.y = 0.08;
    this.boomPivot.add(this.sail);
    this.body.add(this.boomPivot);

    // Forestay and backstay lines for silhouette.
    const top = new THREE.Vector3(0, MAST_HEIGHT + 0.4, MAST_Z);
    for (const end of [new THREE.Vector3(0, 1.25, -3.7), new THREE.Vector3(0, 1.0, 3.35)]) {
      const stay = paintedMesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 3), shade('ink', 1.4));
      stay.position.copy(top).add(end).multiplyScalar(0.5);
      stay.scale.y = top.distanceTo(end);
      stay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(top).normalize());
      this.body.add(stay);
    }

    this.pennant = new THREE.Mesh(buildPennant(), clothMaterial);
    this.pennant.position.set(0, MAST_HEIGHT + 0.55, MAST_Z);
    this.body.add(this.pennant);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // Thin curved cloth would shadow itself (acne); it only casts.
    this.sail.receiveShadow = false;
    this.pennant.receiveShadow = false;
  }

  /**
   * @param twa signed true wind angle (radians, + = wind over starboard)
   * @param sail sail setting 0–1
   * @param efficiency polar efficiency 0–1 at the current angle
   */
  animate(dt: number, twa: number, sail: number, efficiency: number, windStrength: number, heading: number, windFrom: number): void {
    this.time += dt;
    const side = twa >= 0 ? 1 : -1;
    const absTwa = Math.abs(twa);

    const target = -side * clamp((absTwa - 25 * DEG) * 0.55, 4 * DEG, 80 * DEG);
    this.boomAngle = damp(this.boomAngle, target, 2.2, dt);
    this.boomPivot.rotation.y = this.boomAngle;

    this.sail.scale.y = 0.06 + 0.94 * sail;
    this.sail.visible = sail > 0.01;
    const filled = efficiency > 0.2;
    // Belly grows with wind strength and how well the sail is drawing.
    this.belly = damp(this.belly, filled ? (0.3 + 0.45 * windStrength) * efficiency : 0.1, 3, dt);
    const luff = filled ? 0.015 * windStrength : 0.2;
    const posAttr = this.sail.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const height = MAST_HEIGHT - BOOM_HEIGHT;
    for (let i = 0; i < arr.length; i += 3) {
      const y = this.sailRest[i + 1]!;
      const z = this.sailRest[i + 2]!;
      const v = y / height;
      const chord = Math.max(BOOM_LENGTH * (1 - v), 0.05);
      const u = clamp(z / chord, 0, 1);
      // Camber: deepest ~40% back from the luff, flatter near the head.
      const shape = Math.sin(Math.PI * u ** 0.8) * (1 - v * 0.55);
      arr[i] = -side * this.belly * shape + luff * shape * Math.sin(this.time * (filled ? 7 : 22) + u * 6 + v * 3);
    }
    posAttr.needsUpdate = true;
    this.sail.geometry.computeVertexNormals();

    const downwind = windFrom + Math.PI;
    this.pennant.rotation.y = -(downwind - heading) + Math.PI;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
