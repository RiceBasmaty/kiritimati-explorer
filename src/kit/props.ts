/**
 * Small reusable low-poly props, written into a Batch (so hundreds of them
 * cost a few draw calls). All sizes in metres; (x, y, z) is the base point.
 */
import * as THREE from 'three';
import type { Batch } from './batch';
import { flatMaterial } from './materials';
import type { PaletteKey } from './palette';

type Rng = () => number;

/** Rounded broadleaf tree (eucalypt/fig-ish). */
export function addTree(b: Batch, x: number, y: number, z: number, rng: Rng, scale = 1): void {
  const h = (3 + rng() * 2.5) * scale;
  b.add(new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, h, 5), flatMaterial('trunk'), [x, y + h / 2, z]);
  const r = (1.8 + rng() * 1.2) * scale;
  b.add(new THREE.IcosahedronGeometry(r, 0), flatMaterial(rng() > 0.5 ? 'foliage' : 'grassDark'), [x, y + h + r * 0.4, z], [rng(), rng() * 3, 0], [1, 0.8, 1]);
}

/** Coconut palm with a leaning, segmented trunk and drooping fronds. */
export function addPalm(b: Batch, x: number, y: number, z: number, rng: Rng, scale = 1): void {
  const lean = (rng() - 0.5) * 0.5;
  const dir = rng() * Math.PI * 2;
  const segs = 4;
  const segH = 1.6 * scale;
  let px = x, py = y, pz = z;
  for (let i = 0; i < segs; i++) {
    const tilt = lean * (i + 1) * 0.35;
    b.add(new THREE.CylinderGeometry(0.16 * scale, 0.2 * scale, segH, 5), flatMaterial('trunk'), [px, py + segH / 2, pz], [Math.cos(dir) * tilt, 0, Math.sin(dir) * tilt]);
    px += Math.sin(dir) * Math.sin(tilt) * segH;
    pz += Math.cos(dir) * Math.sin(tilt) * segH;
    py += Math.cos(tilt) * segH * 0.98;
  }
  const fronds = 7;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rng() * 0.4;
    const len = (2.4 + rng() * 0.6) * scale;
    const frond = new THREE.ConeGeometry(0.45 * scale, len, 3);
    frond.rotateX(Math.PI / 2); // point along +z
    frond.translate(0, 0, len / 2);
    b.add(frond, flatMaterial('foliage'), [px, py, pz], [0.55 + rng() * 0.25, a, 0], [1, 0.25, 1]);
  }
}

/** Simple house with a pitched (4-sided pyramid) roof. */
export function addHouse(b: Batch, x: number, y: number, z: number, rot: number, rng: Rng, wall: PaletteKey = 'white', roof: PaletteKey = 'roofRed'): void {
  const w = 4 + rng() * 2;
  const d = 4 + rng() * 2;
  const h = 2.6 + rng();
  b.add(new THREE.BoxGeometry(w, h, d), flatMaterial(wall), [x, y + h / 2, z], [0, rot, 0]);
  // Unit square pyramid (axis-aligned after the 45° turn), scaled to the walls plus eaves.
  const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
  roofGeo.rotateY(Math.PI / 4);
  b.add(roofGeo, flatMaterial(roof), [x, y + h + 0.9, z], [0, rot, 0], [w + 0.6, 1.8, d + 0.6]);
}

/** Block / tower for a city skyline. */
export function addTower(b: Batch, x: number, y: number, z: number, w: number, d: number, h: number, mat: PaletteKey): void {
  b.add(new THREE.BoxGeometry(w, h, d), flatMaterial(mat), [x, y + h / 2, z]);
  if (h > 25) b.add(new THREE.BoxGeometry(w * 0.6, 2, d * 0.6), flatMaterial('concrete'), [x, y + h + 1, z]);
}

/** Navigation buoy / beacon: pole and coloured top mark. Returned as a group so it can bob. */
export function buoy(color: number): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 1.6, 8), flatMaterial(color));
  base.position.y = 0.3;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4, 5), flatMaterial('hullDark'));
  pole.position.y = 3;
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.2, 4), flatMaterial(color));
  top.position.y = 5.4;
  g.add(base, pole, top);
  return g;
}
