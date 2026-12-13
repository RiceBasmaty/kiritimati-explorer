/**
 * Building kit: a small immediate-mode mesher for chunky, cosy, low-poly
 * buildings (docs/AUDIT-AND-PLAN.md §3.3, §3.5).
 *
 * Archetypes draw in a local "lot" frame (metres): the street front faces +z,
 * width runs along x in [-w/2, w/2], depth along z in [-d/2, d/2], y is up
 * from the ground. `setFrame` places the lot in the output (island-local or
 * gallery) space with a rotation, so archetype code never deals with
 * orientation. Faces are flat-shaded vertex colours drawn with the shared
 * stylised material: one draw call per chunk, no textures.
 *
 * Winding convention: `face(c, u, v)` is a parallelogram centred on c with
 * half-axes u and v; its outward normal is u × v. On a ring that is
 * counter-clockwise seen from above (negative shoelace area in x/z, +z south),
 * the edge a → b has outward normal (−dz, dx).
 */
import * as THREE from 'three';
import { stylisedMaterial } from '../style/materials';

export type P2 = [number, number];
export type V3 = [number, number, number];

export class Mesher {
  private pos: number[] = [];
  private col: number[] = [];
  // Lot frame.
  private fx = 0;
  private fz = 0;
  private cos = 1;
  private sin = 0;
  private fy = 0;
  // Vertical colour gradient (cosy: lighter toward the top).
  private gy0 = 0;
  private gh = 0;
  private gk = 0;

  /** Place subsequent geometry: lot origin at (x, y, z), rotated by `rot` radians about +y. */
  setFrame(x: number, y: number, z: number, rot: number): this {
    this.fx = x;
    this.fy = y;
    this.fz = z;
    this.cos = Math.cos(rot);
    this.sin = Math.sin(rot);
    return this;
  }

  /** Colours between y0 and y0 + h (lot space) are scaled from 1 − k/2 to 1 + k/2. 0 turns it off. */
  gradient(y0: number, h: number, k: number): this {
    this.gy0 = y0;
    this.gh = Math.max(h, 1e-3);
    this.gk = k;
    return this;
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  private vert(x: number, y: number, z: number, c: THREE.Color): void {
    this.pos.push(this.fx + x * this.cos + z * this.sin, this.fy + y, this.fz - x * this.sin + z * this.cos);
    let k = 1;
    if (this.gk) k = 1 + this.gk * (Math.min(1, Math.max(0, (y - this.gy0) / this.gh)) - 0.5);
    this.col.push(c.r * k, c.g * k, c.b * k);
  }

  tri(a: V3, b: V3, d: V3, c: THREE.Color): void {
    this.vert(a[0], a[1], a[2], c);
    this.vert(b[0], b[1], b[2], c);
    this.vert(d[0], d[1], d[2], c);
  }

  /** Quad p0 → p1 → p2 → p3, counter-clockwise seen from the front. */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, c: THREE.Color): void {
    this.tri(p0, p1, p2, c);
    this.tri(p0, p2, p3, c);
  }

  /** Both sides of a quad (thin parts: railings, fins, awnings seen from below). */
  quad2(p0: V3, p1: V3, p2: V3, p3: V3, front: THREE.Color, back: THREE.Color = front): void {
    this.quad(p0, p1, p2, p3, front);
    this.quad(p3, p2, p1, p0, back);
  }

  /** Parallelogram centred on c with half-axes u, v; normal u × v. */
  face(c: V3, u: V3, v: V3, col: THREE.Color): void {
    this.quad(
      [c[0] - u[0] - v[0], c[1] - u[1] - v[1], c[2] - u[2] - v[2]],
      [c[0] + u[0] - v[0], c[1] + u[1] - v[1], c[2] + u[2] - v[2]],
      [c[0] + u[0] + v[0], c[1] + u[1] + v[1], c[2] + u[2] + v[2]],
      [c[0] - u[0] + v[0], c[1] - u[1] + v[1], c[2] - u[2] + v[2]],
      col,
    );
  }

  /** Axis-aligned (in lot space) box from y0 to y1, optionally rotated about its own centre. No bottom face. */
  box(cx: number, y0: number, cz: number, sx: number, h: number, sz: number, col: THREE.Color, top: THREE.Color = col, rot = 0): void {
    const hx = sx / 2, hz = sz / 2, hy = h / 2, cy = y0 + hy;
    const c = Math.cos(rot), s = Math.sin(rot);
    const X: V3 = [hx * c, 0, -hx * s];
    const Z: V3 = [hz * s, 0, hz * c];
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    const Y: V3 = [0, hy, 0];
    const at = (v: V3, k: number): V3 => [cx + v[0] * k, cy + v[1] * k, cz + v[2] * k];
    this.face(at(Z, 1), X, Y, col); // +z
    this.face(at(Z, -1), neg(X), Y, col); // −z
    this.face(at(X, 1), neg(Z), Y, col); // +x
    this.face(at(X, -1), Z, Y, col); // −x
    this.face([cx, y0 + h, cz], X, neg(Z), top); // top
  }

  /** Vertical cylinder / prism with n sides (posts, tanks, columns). */
  cylinder(cx: number, y0: number, cz: number, r: number, h: number, n: number, col: THREE.Color, top: THREE.Color = col, r1 = r): void {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const p0: V3 = [cx + Math.cos(a0) * r, y0, cz - Math.sin(a0) * r];
      const p1: V3 = [cx + Math.cos(a1) * r, y0, cz - Math.sin(a1) * r];
      const q0: V3 = [cx + Math.cos(a0) * r1, y0 + h, cz - Math.sin(a0) * r1];
      const q1: V3 = [cx + Math.cos(a1) * r1, y0 + h, cz - Math.sin(a1) * r1];
      this.quad(p0, p1, q1, q0, col);
      if (r1 > 0.01) this.tri([cx, y0 + h, cz], q0, q1, top);
    }
  }

  /** Walls of a ring (CCW from above) from y0 to y1. */
  walls(ring: readonly P2[], y0: number, y1: number, col: THREE.Color): void {
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i]!;
      const [bx, bz] = ring[(i + 1) % ring.length]!;
      this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], col);
    }
  }

  /** Inner face of a parapet (the walls reversed) so flat roofs aren't see-through from above. */
  innerWalls(ring: readonly P2[], y0: number, y1: number, col: THREE.Color): void {
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i]!;
      const [bx, bz] = ring[(i + 1) % ring.length]!;
      this.quad([ax, y1, az], [bx, y1, bz], [bx, y0, bz], [ax, y0, az], col);
    }
  }

  /** Flat polygon cap at height y facing up. */
  cap(ring: readonly P2[], y: number, col: THREE.Color): void {
    const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
    for (const [i, j, k] of tris) {
      const a = ring[i!]!, b = ring[j!]!, d = ring[k!]!;
      const cross = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
      if (cross > 0) this.tri([a[0], y, a[1]], [d[0], y, d[1]], [b[0], y, b[1]], col);
      else this.tri([a[0], y, a[1]], [b[0], y, b[1]], [d[0], y, d[1]], col);
    }
  }

  /** Mesh with the shared stylised material; resets the mesher. */
  build(name: string, castShadow = true): THREE.Mesh | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('sway', new THREE.BufferAttribute(new Float32Array((this.pos.length / 3) * 2), 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, stylisedMaterial);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    this.pos = [];
    this.col = [];
    return m;
  }
}

// ---------------------------------------------------------------------------
// Edges and facades
// ---------------------------------------------------------------------------

/** A wall edge a → b in lot space with its outward normal. */
export interface Edge {
  a: P2;
  b: P2;
  len: number;
  /** Unit vector along the edge. */
  u: P2;
  /** Outward unit normal. */
  n: P2;
}

export function edge(a: P2, b: P2): Edge {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1e-6;
  return { a, b, len, u: [dx / len, dz / len], n: [-dz / len, dx / len] };
}

export function edges(ring: readonly P2[]): Edge[] {
  return ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]!));
}

/** Lot rectangle ring (CCW from above), front edge first (facing +z). */
export function lotRing(w: number, d: number): P2[] {
  return [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
}

/** Point on an edge at distance `s` from a, pushed `out` metres along the normal, at height y. */
export function onEdge(e: Edge, s: number, y: number, out = 0): V3 {
  return [e.a[0] + e.u[0] * s + e.n[0] * out, y, e.a[1] + e.u[1] * s + e.n[1] * out];
}

export interface WindowSpec {
  w: number;
  h: number;
  /** Sill height above the storey floor. */
  sill: number;
  /** Centre-to-centre spacing. */
  spacing: number;
  /** Clear wall left at each end of the edge. */
  margin?: number;
  glass: THREE.Color;
  frame?: THREE.Color;
  /** Frame width around the glass (metres). */
  frameW?: number;
  /** Pointed (gothic) or round-ish (three-segment) head. */
  head?: 'flat' | 'arch' | 'pointed';
  /** Shutters either side (colour). */
  shutters?: THREE.Color;
}

/** Window centres (distance along the edge) for a spec, evenly spread and centred. */
export function windowSlots(len: number, spec: Pick<WindowSpec, 'w' | 'spacing' | 'margin'>): number[] {
  const margin = spec.margin ?? 0.8;
  const usable = len - 2 * margin;
  if (usable < spec.w) return [];
  const n = Math.max(1, Math.floor((usable - spec.w) / spec.spacing) + 1);
  const span = (n - 1) * spec.spacing;
  const start = len / 2 - span / 2;
  return Array.from({ length: n }, (_, i) => start + i * spec.spacing);
}

/** One window on an edge, centred at distance s, sill at y. */
export function windowAt(m: Mesher, e: Edge, s: number, y: number, spec: WindowSpec): void {
  const fw = spec.frameW ?? 0.15;
  const along = (k: number): V3 => [e.u[0] * k, 0, e.u[1] * k];
  if (spec.frame) {
    const c = onEdge(e, s, y + spec.h / 2, 0.04);
    m.face(c, along(spec.w / 2 + fw), [0, spec.h / 2 + fw, 0], spec.frame);
    // Sill: a slim ledge.
    const sc = onEdge(e, s, y - fw, 0.12);
    m.face(sc, along(spec.w / 2 + fw * 1.6), [-e.n[0] * 0.1, 0.05, -e.n[1] * 0.1], spec.frame);
  }
  const g = onEdge(e, s, y + spec.h / 2, 0.08);
  m.face(g, along(spec.w / 2), [0, spec.h / 2, 0], spec.glass);
  if (spec.head && spec.head !== 'flat') {
    const top = y + spec.h;
    const rise = spec.head === 'pointed' ? spec.w * 0.7 : spec.w * 0.45;
    const l = onEdge(e, s - spec.w / 2, top, 0.08), r = onEdge(e, s + spec.w / 2, top, 0.08);
    if (spec.head === 'pointed') {
      m.tri(l, r, onEdge(e, s, top + rise, 0.08), spec.glass);
    } else {
      const ml = onEdge(e, s - spec.w * 0.3, top + rise * 0.8, 0.08), mr = onEdge(e, s + spec.w * 0.3, top + rise * 0.8, 0.08);
      m.quad(l, r, mr, ml, spec.glass);
      m.tri(ml, mr, onEdge(e, s, top + rise, 0.08), spec.glass);
    }
    if (spec.frame) {
      const fl = onEdge(e, s - spec.w / 2 - fw, top, 0.04), fr = onEdge(e, s + spec.w / 2 + fw, top, 0.04);
      m.tri(fl, fr, onEdge(e, s, top + rise + fw * 1.5, 0.04), spec.frame);
    }
  }
  if (spec.shutters) {
    for (const side of [-1, 1]) {
      const c = onEdge(e, s + side * (spec.w / 2 + fw + spec.w * 0.25), y + spec.h / 2, 0.06);
      m.face(c, along(spec.w * 0.24), [0, spec.h / 2, 0], spec.shutters);
    }
  }
}

/** Rows of windows on an edge: one row per storey from `firstStorey`. */
export function windowRows(m: Mesher, e: Edge, opts: { y0: number; storeyH: number; from: number; to: number; spec: WindowSpec; skip?: (storey: number, slot: number) => boolean }): void {
  const slots = windowSlots(e.len, opts.spec);
  for (let st = opts.from; st < opts.to; st++) {
    const y = opts.y0 + st * opts.storeyH + opts.spec.sill;
    slots.forEach((s, i) => {
      if (!opts.skip?.(st, i)) windowAt(m, e, s, y, opts.spec);
    });
  }
}

/** A horizontal band (string course, spandrel, sign board) on an edge, slightly proud of the wall. */
export function band(m: Mesher, e: Edge, y: number, h: number, col: THREE.Color, out = 0.1, from = 0, to = e.len): void {
  const c = onEdge(e, (from + to) / 2, y + h / 2, out);
  m.face(c, [(e.u[0] * (to - from)) / 2, 0, (e.u[1] * (to - from)) / 2], [0, h / 2, 0], col);
}

/** A ledge (cornice) running along an edge: a box-like strip projecting `depth`. */
export function cornice(m: Mesher, e: Edge, y: number, h: number, depth: number, col: THREE.Color, top: THREE.Color = col): void {
  const a0 = onEdge(e, -depth, y, 0), b0 = onEdge(e, e.len + depth, y, 0);
  const a1 = onEdge(e, -depth, y, depth), b1 = onEdge(e, e.len + depth, y, depth);
  // Front, underside and top.
  m.quad(a1, b1, [b1[0], y + h, b1[2]], [a1[0], y + h, a1[2]], col);
  m.quad(a0, b0, b1, a1, col.clone().multiplyScalar(0.8));
  m.quad([a1[0], y + h, a1[2]], [b1[0], y + h, b1[2]], [b0[0], y + h, b0[2]], [a0[0], y + h, a0[2]], top);
}

/** Awning or veranda roof along an edge: a sloped sheet from the wall out to `depth`, optional posts. */
export function awning(m: Mesher, e: Edge, opts: { y: number; depth: number; drop?: number; from?: number; to?: number; col: THREE.Color; under?: THREE.Color; posts?: { col: THREE.Color; spacing: number; r?: number }; fascia?: THREE.Color }): void {
  const from = opts.from ?? 0, to = opts.to ?? e.len;
  const drop = opts.drop ?? 0.35;
  const w0 = onEdge(e, from, opts.y, 0.02), w1 = onEdge(e, to, opts.y, 0.02);
  const o0 = onEdge(e, from, opts.y - drop, opts.depth), o1 = onEdge(e, to, opts.y - drop, opts.depth);
  // Top (outward, up) and underside.
  m.quad2(o0, o1, w1, w0, opts.col, opts.under ?? opts.col.clone().multiplyScalar(0.7));
  if (opts.fascia) {
    m.quad(o0, o1, [o1[0], o1[1] - 0.3, o1[2]], [o0[0], o0[1] - 0.3, o0[2]], opts.fascia);
    m.quad([o0[0], o0[1] - 0.3, o0[2]], [o1[0], o1[1] - 0.3, o1[2]], o1, o0, opts.fascia);
  }
  if (opts.posts) {
    const n = Math.max(1, Math.round((to - from) / opts.posts.spacing));
    for (let i = 0; i <= n; i++) {
      const p = onEdge(e, from + ((to - from) * i) / n, 0, opts.depth - 0.15);
      m.cylinder(p[0], 0, p[2], opts.posts.r ?? 0.08, opts.y - drop, 4, opts.posts.col);
    }
  }
}

/** Railing panel along an edge at height y (both sides), e.g. a balcony front or cast-iron lace. */
export function railing(m: Mesher, e: Edge, y: number, h: number, out: number, col: THREE.Color, from = 0, to = e.len): void {
  const p0 = onEdge(e, from, y, out), p1 = onEdge(e, to, y, out);
  m.quad2(p0, p1, [p1[0], y + h, p1[2]], [p0[0], y + h, p0[2]], col);
}

// ---------------------------------------------------------------------------
// Roofs (lot space: rectangle w × d centred on the origin, front at +z)
// ---------------------------------------------------------------------------

export interface RoofOpts {
  y: number;
  rise: number;
  overhang?: number;
  col: THREE.Color;
  /** Colour of the gable-end triangles (wall). */
  gable?: THREE.Color;
  /** Underside colour (soffit). */
  under?: THREE.Color;
  /** Ridge runs along x (default) or along z. */
  ridge?: 'x' | 'z';
}

/** Gable (hip = false) or hip roof over a w × d rectangle at the lot origin (or offset cx, cz). */
export function pitchedRoof(m: Mesher, w: number, d: number, o: RoofOpts & { hip?: boolean; cx?: number; cz?: number; dark?: number }): void {
  const ov = o.overhang ?? 0.4;
  const along = (o.ridge ?? (w >= d ? 'x' : 'z')) === 'x';
  // Work in a frame where the ridge runs along X: L long half, S short half.
  const L = (along ? w : d) / 2 + ov, S = (along ? d : w) / 2 + ov;
  const inset = o.hip ? Math.min(S, L * 0.9) : 0;
  const cx = o.cx ?? 0, cz = o.cz ?? 0;
  // Eaves continue the slope past the wall line by the overhang.
  const Y = o.y - (o.rise * ov) / Math.max(S - ov, 0.1);
  const R = o.y + o.rise;
  const map = (x: number, y: number, z: number): V3 => (along ? [cx + x, y, cz + z] : [cx + z, y, cz - x]);
  const under = o.under ?? o.col.clone().multiplyScalar(0.62);
  const dark = o.col.clone().multiplyScalar(o.dark ?? 0.84);
  const slope = (p: V3[], c: THREE.Color): void => {
    if (p.length === 4) {
      m.quad(p[0]!, p[1]!, p[2]!, p[3]!, c);
      m.quad(p[3]!, p[2]!, p[1]!, p[0]!, under);
    } else {
      m.tri(p[0]!, p[1]!, p[2]!, c);
      m.tri(p[2]!, p[1]!, p[0]!, under);
    }
  };
  // Front (+z) and back (−z) slopes.
  slope([map(-L, Y, S), map(L, Y, S), map(L - inset, R, 0), map(-L + inset, R, 0)], o.col);
  slope([map(L, Y, -S), map(-L, Y, -S), map(-L + inset, R, 0), map(L - inset, R, 0)], dark);
  if (o.hip) {
    slope([map(L, Y, S), map(L, Y, -S), map(L - inset, R, 0)], o.col.clone().multiplyScalar(0.92));
    slope([map(-L, Y, -S), map(-L, Y, S), map(-L + inset, R, 0)], dark);
  } else {
    const g = o.gable ?? o.col;
    const Lw = L - ov, Sw = S - ov;
    m.tri(map(Lw, o.y, Sw), map(Lw, o.y, -Sw), map(Lw, R, 0), g);
    m.tri(map(-Lw, o.y, -Sw), map(-Lw, o.y, Sw), map(-Lw, R, 0), g);
  }
}

/** Single-slope (skillion) roof falling from the back (−z) to the front (+z). */
export function skillionRoof(m: Mesher, w: number, d: number, o: { y: number; rise: number; overhang?: number; col: THREE.Color; side?: THREE.Color; cx?: number; cz?: number; fallTo?: 1 | -1 }): void {
  const ov = o.overhang ?? 0.3, cx = o.cx ?? 0, cz = o.cz ?? 0;
  const f = o.fallTo ?? 1;
  const hx = w / 2 + ov, hz = d / 2 + ov;
  const lo = o.y, hi = o.y + o.rise;
  const p = (x: number, y: number, z: number): V3 => [cx + x, y, cz + z * f];
  const a = p(-hx, lo, hz), b = p(hx, lo, hz), c = p(hx, hi, -hz), d2 = p(-hx, hi, -hz);
  if (f === 1) m.quad2(a, b, c, d2, o.col, o.col.clone().multiplyScalar(0.62));
  else m.quad2(b, a, d2, c, o.col, o.col.clone().multiplyScalar(0.62));
  // Wall infill triangles on the sides.
  const s = o.side ?? o.col;
  const wx = w / 2, wz = d / 2;
  const t = (x: number, z: number, y: number): V3 => [cx + x, y, cz + z * f];
  if (f === 1) {
    m.tri(t(wx, wz, lo), t(wx, -wz, lo), t(wx, -wz, hi), s);
    m.tri(t(-wx, -wz, lo), t(-wx, wz, lo), t(-wx, -wz, hi), s);
  } else {
    m.tri(t(wx, -wz, lo), t(wx, wz, lo), t(wx, -wz, hi), s);
    m.tri(t(-wx, wz, lo), t(-wx, -wz, lo), t(-wx, -wz, hi), s);
  }
}

/** Flat roof with a parapet over a ring. */
export function flatRoof(m: Mesher, ring: readonly P2[], y: number, parapet: number, wall: THREE.Color, roof: THREE.Color, coping?: THREE.Color): void {
  if (parapet > 0) {
    m.walls(ring, y, y + parapet, wall);
    m.innerWalls(ring, y, y + parapet, wall.clone().multiplyScalar(0.8));
    if (coping) for (const e of edges(ring)) band(m, e, y + parapet - 0.18, 0.2, coping, 0.06);
  }
  m.cap(ring, y + 0.02, roof);
}

// ---------------------------------------------------------------------------
// Small props on buildings
// ---------------------------------------------------------------------------

export function chimney(m: Mesher, x: number, y: number, z: number, h: number, col: THREE.Color, cap: THREE.Color): void {
  m.box(x, y, z, 0.7, h, 0.9, col);
  m.box(x, y + h, z, 0.9, 0.18, 1.1, cap);
}

/** Rooftop plant: AC boxes, a water tank, a lift overrun. Deterministic from rng. */
export function rooftopClutter(m: Mesher, w: number, d: number, y: number, rng: () => number, col: THREE.Color, dark: THREE.Color): void {
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const bx = (rng() - 0.5) * w * 0.5, bz = (rng() - 0.5) * d * 0.5;
    const s = 1.2 + rng() * 2.5;
    m.box(bx, y, bz, s, 1 + rng() * 1.8, s * (0.6 + rng() * 0.6), rng() < 0.5 ? col : dark);
  }
}
