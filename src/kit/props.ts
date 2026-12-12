/**
 * Hand-shaped low-poly props, written into a Batch. Each function builds its
 * geometry vertex by vertex (or from a lightly modified primitive) so the
 * silhouettes read clearly at a distance. Sizes in metres; (x, y, z) is the
 * base point in the batch's space.
 */
import * as THREE from 'three';
import { shade } from '../style/palette';
import type { Token } from '../style/palette';
import { paint } from '../style/materials';
import type { Batch } from './batch';

type Rng = () => number;

const UP = new THREE.Vector3(0, 1, 0);

/** A tapered tube segment from a to b (open ended), built along the segment direction. */
function segment(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, sides = 6): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, true);
  g.translate(0, len / 2, 0);
  const dir = b.clone().sub(a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** A palm frond along +z: a drooping spine with folded, serrated leaflets on both sides. */
function frondGeometry(len: number, width: number, droop: number): THREE.BufferGeometry {
  const N = 7;
  const pos: number[] = [];
  const spine: THREE.Vector3[] = [];
  const left: THREE.Vector3[] = [];
  const right: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = len * (0.32 * t - (0.32 + droop) * t * t);
    const z = len * t;
    spine.push(new THREE.Vector3(0, y, z));
    const w = width * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (1 - 0.25 * t);
    const serr = i % 2 === 0 ? 0 : len / N * 0.45;
    // Leaflets fold down from the spine (V section), trailing slightly backward.
    left.push(new THREE.Vector3(-w, y - w * 0.5, z - serr));
    right.push(new THREE.Vector3(w, y - w * 0.5, z - serr));
  }
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < N; i++) {
    tri(spine[i]!, left[i]!, spine[i + 1]!);
    tri(spine[i + 1]!, left[i]!, left[i + 1]!);
    tri(spine[i]!, spine[i + 1]!, right[i]!);
    tri(spine[i + 1]!, right[i + 1]!, right[i]!);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Coconut palm: curved, ringed trunk, crown of drooping fronds, a few coconuts. */
export function addPalm(b: Batch, x: number, y: number, z: number, rng: Rng, scale = 1): void {
  const H = (6.5 + rng() * 3) * scale;
  const lean = (0.12 + rng() * 0.22) * H;
  const dir = rng() * Math.PI * 2;
  const dx = Math.cos(dir), dz = Math.sin(dir);
  const N = 6;
  const point = (t: number): THREE.Vector3 => new THREE.Vector3(dx * lean * t * t, H * t, dz * lean * t * t);
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    const g = segment(point(t0), point(t1), 0.26 * scale * (1 - t0 * 0.35), 0.26 * scale * (1 - t1 * 0.35));
    b.add(g, i % 2 ? 'timber' : shade('timber', 0.78), [x, y, z], [0, 0, 0], 1, {
      ao: i === 0 ? 1.2 : 0,
      sway: (_t, _x, py) => (py / H) ** 2 * 0.3,
      swayFrequency: 1.3,
    });
  }
  const top = point(1);
  const fronds = 8 + Math.floor(rng() * 3);
  for (let i = 0; i < fronds; i++) {
    const yaw = (i / fronds) * Math.PI * 2 + rng() * 0.3;
    const len = (3.4 + rng() * 1.2) * scale;
    const tone = rng() > 0.5 ? 'foliageLight' : shade('foliageLight', 0.85, 'foliageDark', 0.3);
    b.add(frondGeometry(len, 0.75 * scale, 0.35 + rng() * 0.25), tone, [x + top.x, y + top.y, z + top.z], [-0.15 + rng() * 0.3, yaw, 0], 1, {
      doubleSide: true,
      sway: (_t, _x, _y, fz) => 0.3 + (fz / len) * 0.9,
      swayFrequency: 1.3,
      jitter: 0.06,
    });
  }
  for (let i = 0; i < 3; i++) {
    const a = rng() * Math.PI * 2;
    b.add(new THREE.IcosahedronGeometry(0.22 * scale, 0), shade('timber', 0.6, 'foliageDark', 0.3), [x + top.x + Math.cos(a) * 0.3, y + top.y - 0.35, z + top.z + Math.sin(a) * 0.3], [0, 0, 0], 1, {
      sway: () => 0.3,
      swayFrequency: 1.3,
    });
  }
}

/** Broadleaf tree (eucalypt / fig-like): trunk with a fork and 3 clumped crowns. */
export function addTree(b: Batch, x: number, y: number, z: number, rng: Rng, scale = 1): void {
  const h = (3.2 + rng() * 2.2) * scale;
  const base = new THREE.Vector3(0, 0, 0);
  const fork = new THREE.Vector3((rng() - 0.5) * 0.6, h * 0.65, (rng() - 0.5) * 0.6);
  b.add(segment(base, fork, 0.32 * scale, 0.22 * scale, 5), shade('timber', 0.7), [x, y, z], [0, 0, 0], 1, { ao: 1 });
  const crowns = 3;
  for (let i = 0; i < crowns; i++) {
    const a = (i / crowns) * Math.PI * 2 + rng();
    const tip = new THREE.Vector3(fork.x + Math.cos(a) * 0.9 * scale, h, fork.z + Math.sin(a) * 0.9 * scale);
    b.add(segment(fork, tip, 0.16 * scale, 0.1 * scale, 4), shade('timber', 0.7), [x, y, z]);
    const r = (1.5 + rng() * 0.9) * scale;
    const g = new THREE.IcosahedronGeometry(r, 0);
    b.add(g, i === 0 ? 'foliageDark' : shade('foliageDark', 1.15, 'foliageLight', 0.35), [x + tip.x, y + tip.y + r * 0.45, z + tip.z], [rng() * 3, rng() * 3, 0], [1, 0.78, 1], {
      sway: () => 0.12,
      swayFrequency: 0.9,
      jitter: 0.07,
    });
  }
}

/** Weathered rock: a displaced icosahedron, flattened and half-buried. */
export function addRock(b: Batch, x: number, y: number, z: number, size: number, rng: Rng, token: Token = 'rock'): void {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) seen.set(key, (k = 0.75 + rng() * 0.5));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.7, p.getZ(i) * k);
  }
  b.add(g, token, [x, y - size * 0.25, z], [0, rng() * 6, 0], [size, size, size * (0.8 + rng() * 0.4)], { ao: size * 0.8, jitter: 0.05 });
}

/** Cottage: whitewashed walls, hipped red roof, door and shutters. */
export function addHouse(b: Batch, x: number, y: number, z: number, rot: number, rng: Rng, wall: Token = 'whitewash'): void {
  const w = 4.5 + rng() * 2;
  const d = 4 + rng() * 2;
  const h = 2.8 + rng() * 0.8;
  b.add(new THREE.BoxGeometry(w, h, d), wall, [x, y + h / 2, z], [0, rot, 0], 1, { ao: 1.4 });
  const roof = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
  roof.rotateY(Math.PI / 4);
  b.add(roof, 'roofRed', [x, y + h + 0.95, z], [0, rot, 0], [w + 0.7, 1.9, d + 0.7]);
  // Door on the front (local +z) face.
  const c = Math.cos(rot), s = Math.sin(rot);
  const fx = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
  const [dx, dz] = fx(0, d / 2 + 0.03);
  b.add(new THREE.BoxGeometry(0.9, 1.9, 0.08), shade('timber', 0.75), [dx, y + 0.95, dz], [0, rot, 0]);
  for (const side of [-1, 1]) {
    const [wx, wz] = fx(side * w * 0.3, d / 2 + 0.03);
    b.add(new THREE.BoxGeometry(0.8, 0.8, 0.08), 'glass', [wx, y + h * 0.6, wz], [0, rot, 0]);
  }
}

/**
 * City block with horizontal window bands (vertex colours per face) and an
 * optional setback upper tier. Fog fades distant towers into the haze.
 */
export function addTower(b: Batch, x: number, y: number, z: number, w: number, d: number, h: number, wall: Token, rng: Rng): void {
  const floor = 3.2;
  const tiers = h > 30 && rng() > 0.4 ? 2 : 1;
  const lowerH = tiers === 2 ? h * (0.55 + rng() * 0.15) : h;
  const wallC = shade(wall, 1);
  const glassC = shade('glass', 0.8, 'ink', 0.25);
  /** Window bands on walls; roofs (faces at the very top/bottom) and the parapet stay wall coloured. */
  const band = (localY: number, by: number, bh: number): THREE.Color | null => {
    if (Math.abs(localY - bh) < 1e-3 || Math.abs(localY) < 1e-3 || localY > bh - 1) return null;
    return Math.floor((localY + by) / (floor / 2)) % 2 === 0 ? glassC : null;
  };
  const block = (bw: number, bd: number, bh: number, by: number): void => {
    const floors = Math.max(1, Math.round(bh / (floor / 2)));
    const g = new THREE.BoxGeometry(bw, bh, bd, 1, floors, 1);
    g.translate(0, bh / 2, 0);
    b.add(g, wallC, [x, y + by, z], [0, 0, 0], 1, {
      ao: 3,
      jitter: 0.02,
      faceColor: (_cx, cy) => band(cy, by, bh),
    });
  };
  block(w, d, lowerH, 0);
  if (tiers === 2) block(w * 0.7, d * 0.7, h - lowerH, lowerH);
  b.add(new THREE.BoxGeometry(w * 0.45, 1.6, d * 0.45), 'rock', [x, y + h + 0.8, z], [0, 0, 0], 1);
}

/** Flag on a pole. The cloth flutters with the wind in the vertex shader. */
export function addFlag(b: Batch, x: number, y: number, z: number, poleH: number, token: Token, size = 1): void {
  b.add(new THREE.CylinderGeometry(0.06 * size, 0.08 * size, poleH, 5), 'whitewash', [x, y + poleH / 2, z]);
  const fw = 1.8 * size, fh = 1.1 * size;
  const g = new THREE.PlaneGeometry(fw, fh, 6, 2);
  g.translate(fw / 2, 0, 0);
  b.add(g, token, [x, y + poleH - fh / 2, z], [0, 0, 0], 1, {
    doubleSide: true,
    jitter: 0,
    sway: (_t, fx) => (fx / fw) * 1.4,
    swayFrequency: 4.5,
  });
}

/** Navigation buoy: painted geometry for a bobbing group. */
export function buoyGeometry(token: Token): THREE.BufferGeometry[] {
  const base = new THREE.CylinderGeometry(0.9, 1.2, 1.6, 8);
  base.translate(0, 0.3, 0);
  const band = new THREE.CylinderGeometry(0.95, 0.95, 0.35, 8);
  band.translate(0, 0.9, 0);
  const pole = new THREE.CylinderGeometry(0.12, 0.12, 4, 5);
  pole.translate(0, 3, 0);
  const top = new THREE.ConeGeometry(0.6, 1.2, 4);
  top.translate(0, 5.4, 0);
  return [paint(base, token), paint(band, 'whitewash'), paint(pole, 'ink'), paint(top, token)];
}
