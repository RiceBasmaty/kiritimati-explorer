/**
 * Labelled placeholder shapes for scattered plants and rocks, until "Claude chat: models"
 * delivers the real ones (GAME-PLAN: the engine uses labelled placeholders; no image
 * textures, colour from vertex colours). Every shape has a full mesh (lod0) and a simple
 * one (lod1); the impostor is baked from lod0. Sizes are in metres at scale 1, base at y = 0.
 *
 * Attribute `sway` (0 at the root, 1 at the tips) drives the wind in the vegetation shader.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ScatterShape } from './rules';

export interface PlaceholderShape {
  lod0: THREE.BufferGeometry;
  lod1: THREE.BufferGeometry;
  /** Impostor size (m at scale 1): width and height of the billboard. */
  width: number;
  height: number;
  /** Faceted (rocks): flat normals. */
  flat: boolean;
}

/** Linear colour from sRGB hex. */
const col = (hex: number, k = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(k);

const FOLIAGE_DARK = 0x4e8c5c;
const FOLIAGE_LIGHT = 0xa9cf68;
const BEECH = 0x3f6e3f;
const OLIVE = 0x6f7d45;
const TRUNK = 0x6b5440;
const PALM_TRUNK = 0x9a8466;
const PALM_LEAF = 0x5d9a48;
const ROCK = 0xa79f9b;

let seed = 99173;
const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

/** Paint a geometry one colour, with a sway value per vertex from its height (0 below `from`). */
function paint(g: THREE.BufferGeometry, c: THREE.Color, swayFrom = Infinity, swayTo = Infinity, flat = false): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  if (flat) geo.computeVertexNormals();
  geo.deleteAttribute('uv');
  const n = geo.attributes.position!.count;
  const colours = new Float32Array(n * 3);
  const sway = new Float32Array(n);
  const p = geo.attributes.position!;
  for (let i = 0; i < n; i++) {
    colours.set([c.r, c.g, c.b], i * 3);
    sway[i] = Number.isFinite(swayFrom) ? THREE.MathUtils.clamp((p.getY(i) - swayFrom) / (swayTo - swayFrom), 0, 1) : 0;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geo.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
  if (!flat && !geo.attributes.normal) geo.computeVertexNormals();
  return geo;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('placeholder merge failed');
  return g;
}

/** Thin tapered blades (one triangle each) fanning out from the root; normals face up. */
function blades(count: number, height: number, spread: number, width: number, root: THREE.Color, tip: THREE.Color, arch = 0): THREE.BufferGeometry {
  const pos: number[] = [], colour: number[] = [], sway: number[] = [], normal: number[] = [];
  for (let b = 0; b < count; b++) {
    const a = (b / count) * Math.PI * 2 + rnd() * 0.6;
    const h = height * (0.7 + rnd() * 0.45);
    const lean = spread * (0.4 + rnd() * 0.6);
    const ox = Math.cos(a) * 0.04, oz = Math.sin(a) * 0.04;
    const px = Math.cos(a + Math.PI / 2) * width, pz = Math.sin(a + Math.PI / 2) * width;
    const tx = ox + Math.cos(a) * lean, tz = oz + Math.sin(a) * lean;
    // Two segments when arched: the tip droops outward.
    const segs = arch > 0 ? 2 : 1;
    let lx = ox, lz = oz, ly = 0, w = 1;
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const nx = ox + (tx - ox) * f * (1 + arch * f), nz = oz + (tz - oz) * f * (1 + arch * f);
      const ny = h * (f - arch * 0.35 * f * f);
      const nw = s === segs ? 0 : 0.55;
      const q = [lx - px * w, ly, lz - pz * w, lx + px * w, ly, lz + pz * w, nx + px * nw, ny, nz + pz * nw];
      if (nw === 0) pos.push(...q);
      else pos.push(...q, lx - px * w, ly, lz - pz * w, nx + px * nw, ny, nz + pz * nw, nx - px * nw, ny, nz - pz * nw);
      const verts = nw === 0 ? 3 : 6;
      for (let v = 0; v < verts; v++) {
        const y = pos[pos.length - (verts - v) * 3 + 1]! / h;
        const c = root.clone().lerp(tip, Math.min(1, y));
        colour.push(c.r, c.g, c.b);
        sway.push(Math.min(1, y) ** 1.5);
        normal.push(0, 1, 0);
      }
      lx = nx;
      lz = nz;
      ly = ny;
      w = nw;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(sway, 1));
  return g;
}

/** A lumpy blob of foliage or rock. */
function blob(r: number, detail: number, squash: number, jitter: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position!;
  // Jitter by position, so the copies of a shared corner move together (no cracks).
  const salt = rnd() * 1000;
  for (let i = 0; i < p.count; i++) {
    const h = Math.sin(p.getX(i) * 127.1 + p.getY(i) * 311.7 + p.getZ(i) * 74.7 + salt) * 43758.5453;
    const k = 1 + (h - Math.floor(h) - 0.5) * jitter;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * squash, p.getZ(i) * k);
  }
  g.translate(x, y, z);
  return g;
}

function trunk(r: number, h: number, sides = 6, lean = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r * 0.75, r, h + 1.5, sides, 1);
  g.translate(0, (h + 1.5) / 2 - 1.5, 0); // reaches 1.5 m below the base: never floats on coarse ground
  if (lean) g.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, lean, 0, 0, 0));
  return g;
}

function frond(len: number, angle: number, droop: number, width: number, y: number): THREE.BufferGeometry {
  // A leaf: a bent strip of 3 segments, flat.
  const pos: number[] = [];
  const pts: Array<[number, number]> = [];
  for (let s = 0; s <= 3; s++) {
    const f = s / 3;
    pts.push([len * f, -droop * f * f]);
  }
  for (let s = 0; s < 3; s++) {
    const [x0, y0] = pts[s]!, [x1, y1] = pts[s + 1]!;
    const w0 = width * Math.sin(((s + 0) / 3) * Math.PI * 0.9 + 0.2), w1 = width * Math.sin(((s + 1) / 3) * Math.PI * 0.9 + 0.2) * (s === 2 ? 0.2 : 1);
    pos.push(x0, y0, -w0, x1, y1, -w1, x1, y1, w1, x0, y0, -w0, x1, y1, w1, x0, y0, w0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.rotateY(angle);
  g.translate(0, y, 0);
  return g;
}

const BUILD: Record<ScatterShape, () => PlaceholderShape> = {
  grass: () => {
    const g = blades(7, 0.36, 0.2, 0.06, col(0xffffff, 0.82), col(0xffffff, 1.12));
    return { lod0: g, lod1: g, width: 0.6, height: 0.5, flat: false };
  },
  tussock: () => {
    const g = blades(18, 0.85, 0.45, 0.05, col(0xffffff, 0.6), col(0xffffff, 1.2), 0.6);
    return { lod0: g, lod1: g, width: 1.4, height: 0.9, flat: false };
  },
  broadleaf: () => {
    const crown = merge([blob(2.6, 1, 0.8, 0.25, 0, 5.4, 0), blob(2.1, 1, 0.8, 0.3, 1.4, 4.6, 0.8), blob(2.0, 1, 0.8, 0.3, -1.2, 4.8, -0.9), blob(1.8, 1, 0.85, 0.3, 0.2, 6.6, -0.3)]);
    const lod0 = merge([paint(trunk(0.28, 4.2), col(TRUNK)), paint(crown, col(BEECH), 3.5, 8)]);
    const lod1 = merge([paint(trunk(0.3, 3.5, 4), col(TRUNK)), paint(blob(3.1, 0, 0.85, 0.15, 0, 5.4, 0), col(BEECH), 3.5, 8)]);
    return { lod0, lod1, width: 7, height: 8.4, flat: false };
  },
  conifer: () => {
    const tiers: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const r = 3.2 - i * 0.45, y = 4 + i * 2.2;
      const c = new THREE.ConeGeometry(r, 1.4, 8, 1);
      c.translate(0, y, 0);
      tiers.push(c);
    }
    const lod0 = merge([paint(trunk(0.35, 16), col(TRUNK)), paint(merge(tiers), col(FOLIAGE_DARK, 0.8), 3, 18)]);
    const spire = new THREE.ConeGeometry(3, 14, 6, 1);
    spire.translate(0, 10, 0);
    const lod1 = merge([paint(trunk(0.35, 4, 4), col(TRUNK)), paint(spire, col(FOLIAGE_DARK, 0.8), 3, 18)]);
    return { lod0, lod1, width: 7, height: 17.5, flat: false };
  },
  palm: () => {
    const parts: THREE.BufferGeometry[] = [];
    // A curved trunk: stacked leaning segments.
    let x = 0;
    for (let s = 0; s < 5; s++) {
      const seg = new THREE.CylinderGeometry(0.17, 0.2, 2, 6, 1);
      seg.rotateZ(-0.05 - s * 0.03);
      seg.translate(x + 0.05, 1 + s * 1.9, 0);
      x += 0.1 + s * 0.06;
      parts.push(seg);
    }
    const base = trunk(0.2, 0.1, 6);
    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) fronds.push(frond(3.4 + rnd() * 0.6, (i / 9) * Math.PI * 2 + rnd() * 0.3, 1.6 + rnd() * 0.6, 0.38, 9.4));
    const crown = merge(fronds);
    crown.translate(x, 0, 0);
    const lod0 = merge([paint(merge([...parts, base]), col(PALM_TRUNK)), paint(crown, col(PALM_LEAF), 8, 10)]);
    const simple: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) simple.push(frond(3.6, (i / 5) * Math.PI * 2, 1.8, 0.45, 9.4));
    const c1 = merge(simple);
    c1.translate(x, 0, 0);
    const t1 = new THREE.CylinderGeometry(0.16, 0.2, 11, 4, 1);
    t1.rotateZ(-0.08);
    t1.translate(x / 2, 4, 0);
    const lod1 = merge([paint(t1, col(PALM_TRUNK)), paint(c1, col(PALM_LEAF), 8, 10)]);
    return { lod0, lod1, width: 8, height: 10.5, flat: false };
  },
  pandanus: () => {
    const legs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.CylinderGeometry(0.06, 0.08, 1.6, 4, 1);
      l.rotateZ(0.35);
      l.rotateY((i / 4) * Math.PI * 2);
      l.translate(Math.cos((i / 4) * Math.PI * 2) * 0.35, 0.7, -Math.sin((i / 4) * Math.PI * 2) * 0.35);
      legs.push(l);
    }
    const t = trunk(0.18, 3.2, 6);
    const tufts: THREE.BufferGeometry[] = [];
    for (const [dx, dy, dz] of [[0, 3.6, 0], [0.9, 3.2, 0.4], [-0.8, 3.3, -0.5]] as const) {
      const b = blades(14, 1.3, 0.9, 0.07, col(OLIVE, 0.8), col(OLIVE, 1.1), 0.4);
      b.translate(dx, dy, dz);
      tufts.push(b);
    }
    const lod0 = merge([paint(merge([t, ...legs]), col(PALM_TRUNK, 0.85)), merge(tufts)]);
    const lod1 = merge([paint(trunk(0.2, 3.2, 4), col(PALM_TRUNK, 0.85)), paint(blob(1.6, 0, 0.6, 0.2, 0, 3.8, 0), col(OLIVE), 3, 5)]);
    return { lod0, lod1, width: 4, height: 5, flat: false };
  },
  cabbage: () => {
    const stems: THREE.BufferGeometry[] = [trunk(0.16, 3.2, 5)];
    const tufts: THREE.BufferGeometry[] = [];
    for (const [a, lean] of [[0.3, 0.35], [2.5, 0.3], [4.3, 0.4]] as const) {
      const s = new THREE.CylinderGeometry(0.07, 0.09, 2.2, 4, 1);
      s.rotateZ(lean);
      s.rotateY(a);
      const ex = -Math.sin(lean) * 1.1 * Math.cos(a), ez = Math.sin(lean) * 1.1 * Math.sin(a);
      s.translate(ex, 4.1, ez);
      stems.push(s);
      const b = blades(16, 0.9, 0.7, 0.05, col(OLIVE, 0.9), col(FOLIAGE_LIGHT, 0.9), 0.5);
      b.translate(ex * 2, 5.1, ez * 2);
      tufts.push(b);
    }
    const lod0 = merge([paint(merge(stems), col(PALM_TRUNK, 0.8)), merge(tufts)]);
    const lod1 = merge([paint(trunk(0.16, 3.6, 4), col(PALM_TRUNK, 0.8)), paint(blob(1.1, 0, 0.7, 0.2, 0, 5, 0), col(OLIVE), 4, 6)]);
    return { lod0, lod1, width: 3.5, height: 6.2, flat: false };
  },
  shrub: () => {
    const lod0 = paint(merge([blob(0.8, 1, 0.75, 0.3, 0, 0.55, 0), blob(0.6, 1, 0.75, 0.3, 0.55, 0.45, 0.2), blob(0.55, 1, 0.8, 0.3, -0.4, 0.5, -0.35)]), col(OLIVE, 0.85), 0.3, 1.4);
    const lod1 = paint(blob(0.95, 0, 0.7, 0.2, 0, 0.5, 0), col(OLIVE, 0.85), 0.3, 1.4);
    return { lod0, lod1, width: 2.2, height: 1.3, flat: false };
  },
  flax: () => {
    const g = blades(12, 1.6, 0.35, 0.06, col(0x4f6b39, 0.9), col(0x6f8a45), 0.25);
    const lod1 = blades(6, 1.6, 0.35, 0.09, col(0x4f6b39, 0.9), col(0x6f8a45));
    return { lod0: g, lod1, width: 1.6, height: 1.7, flat: false };
  },
  boulder: () => {
    const g = paint(blob(1, 0, 0.62, 0.35, 0, 0.32, 0), col(ROCK, 0.92), Infinity, Infinity, true);
    return { lod0: g, lod1: g, width: 2, height: 1.1, flat: true };
  },
  rubble: () => {
    const parts = [blob(0.22, 0, 0.6, 0.4, 0, 0.06, 0), blob(0.16, 0, 0.6, 0.4, 0.35, 0.04, 0.2), blob(0.13, 0, 0.6, 0.4, -0.2, 0.03, 0.3)];
    const g = paint(merge(parts), col(ROCK, 0.95), Infinity, Infinity, true);
    const lod1 = paint(new THREE.TetrahedronGeometry(0.25).translate(0, 0.05, 0), col(ROCK, 0.95), Infinity, Infinity, true);
    return { lod0: g, lod1, width: 0.8, height: 0.3, flat: true };
  },
};

const cache = new Map<ScatterShape, PlaceholderShape>();

export function placeholder(shape: ScatterShape): PlaceholderShape {
  let s = cache.get(shape);
  if (!s) {
    s = BUILD[shape]();
    for (const g of [s.lod0, s.lod1]) {
      g.computeBoundingSphere();
      g.computeBoundingBox();
    }
    cache.set(shape, s);
  }
  return s;
}
