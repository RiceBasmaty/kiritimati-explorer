/**
 * Sydney Opera House (Jørn Utzon, opened 1973), at real size, in the game's style.
 *
 * Geometry follows Utzon's "spherical solution": every shell half is a
 * patch of a sphere of the same radius (≈ 75 m, // VERIFY), so the two halves
 * of a shell are mirror images whose spheres intersect in the ridge circle.
 * Each half here is built exactly that way: points on the ridge circle swept
 * along great circles down to the side pedestal. The front free edge is
 * therefore a pointed arch of two great-circle arcs, as on the real building.
 *
 * Layout (metres, local frame: −z = north toward the harbour, x = east):
 *   - Podium of reconstituted granite on Bennelong Point (~ 115 × 150 m)
 *     with the Monumental Steps on the city (south) side.
 *   - Concert Hall (west) and Joan Sutherland Theatre (east), each three
 *     north-facing shells stepping up toward the harbour plus one small
 *     south-facing shell; the highest point is ~67 m above sea level.
 *   - Bennelong restaurant: two small shells at the south-west corner.
 *   - Topaz glass walls hang in the open mouths of the shells.
 * Proportions from the published dimensions (183 × 120 m site, 67 m) and
 * plans; individual shell sizes are estimates. // VERIFY against plans.
 */
import * as THREE from 'three';
import { shade } from '../../style/palette';
import { Mesher, type V3 } from '../kit';

/** Radius of Utzon's sphere, metres. // VERIFY (75.2 m is commonly quoted). */
const SPHERE_R = 75.2;
/** Podium top above the ground of the point. */
const PY = 6;

const C = {
  tile: shade('whitewash', 1.12),
  tileMatt: shade('whitewash', 1.02, 'sand', 0.3),
  rib: shade('sand', 0.9, 'rock', 0.3),
  podium: shade('sand', 0.86, 'roofRed', 0.12),
  podiumDark: shade('sand', 0.7, 'roofRed', 0.15),
  steps: shade('sand', 0.92, 'roofRed', 0.08),
  glass: shade('timber', 0.5, 'ink', 0.25),
  glassWarm: shade('timber', 0.66, 'sun', 0.25),
  hall: shade('sand', 0.75, 'roofRed', 0.15),
};

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const arr = (p: THREE.Vector3): V3 => [p.x, p.y, p.z];

interface ShellSpec {
  /** Hall axis x. */
  x0: number;
  /** Tip (front apex) z and height above the podium. */
  zTip: number;
  h: number;
  /** Side pedestals: z and half-width. */
  zSide: number;
  hw: number;
  /** Back foot on the axis. */
  zBack: number;
  /** Base level (podium top by default). */
  y0?: number;
  /** Glass wall in the mouth. */
  glass?: boolean;
}

/** Sphere of radius R through three points, centred on the side of `inside`. */
function sphereThrough(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, R: number, inside: THREE.Vector3): { o: THREE.Vector3; r: number } {
  const ab = b.clone().sub(a), ac = c.clone().sub(a);
  const n = ab.clone().cross(ac);
  const n2 = n.lengthSq();
  // Circumcentre of the triangle.
  const cc = a.clone().add(
    n.clone().cross(ab).multiplyScalar(ac.lengthSq()).add(ac.clone().cross(n).multiplyScalar(ab.lengthSq())).divideScalar(2 * n2),
  );
  const rc = cc.distanceTo(a);
  const r = Math.max(R, rc * 1.08);
  const off = Math.sqrt(r * r - rc * rc);
  n.normalize();
  const o1 = cc.clone().addScaledVector(n, off), o2 = cc.clone().addScaledVector(n, -off);
  return { o: o1.distanceTo(inside) < o2.distanceTo(inside) ? o1 : o2, r };
}

/** Great-circle interpolation about centre o. */
function slerpOn(o: THREE.Vector3, r: number, p: THREE.Vector3, q: THREE.Vector3, t: number): THREE.Vector3 {
  const a = p.clone().sub(o).normalize(), b = q.clone().sub(o).normalize();
  const ang = a.angleTo(b);
  if (ang < 1e-6) return p.clone();
  const s = Math.sin(ang);
  return o.clone().add(a.multiplyScalar(Math.sin((1 - t) * ang) / s).add(b.multiplyScalar(Math.sin(t * ang) / s)).multiplyScalar(r));
}

/** Build one shell (both halves), its thickness, ribbed underside and glass wall. */
function shell(m: Mesher, s: ShellSpec): void {
  const y0 = s.y0 ?? PY;
  const A = v(s.x0, y0, s.zBack), B = v(s.x0, y0 + s.h, s.zTip);
  const facing = Math.sign(s.zBack - s.zTip); // +1: tip to the north (−z)
  const NT = 14, NS = 7, TH = 1.3;
  for (const side of [-1, 1]) {
    const Cp = v(s.x0 + side * s.hw, y0, s.zSide);
    const inside = v(s.x0 + side * s.hw * 0.25, y0 + 1, (s.zBack + s.zSide) / 2);
    const { o, r } = sphereThrough(A, B, Cp, SPHERE_R, inside);
    // Ridge: the circle where this sphere meets its mirror (in the plane x = x0).
    const q = v(s.x0, o.y, o.z);
    const rho = Math.sqrt(Math.max(r * r - (o.x - s.x0) ** 2, 1e-6));
    const angA = Math.atan2(A.y - q.y, A.z - q.z), angB0 = Math.atan2(B.y - q.y, B.z - q.z);
    let angB = angB0;
    while (angB - angA > Math.PI) angB -= Math.PI * 2;
    while (angA - angB > Math.PI) angB += Math.PI * 2;
    const ridge = (t: number): THREE.Vector3 => {
      const a = angA + (angB - angA) * t;
      return v(s.x0, q.y + Math.sin(a) * rho, q.z + Math.cos(a) * rho);
    };
    // Grid P[t][s]: t along the ridge (back foot → tip), s from the ridge down to the pedestal.
    const P: THREE.Vector3[][] = [];
    for (let i = 0; i <= NT; i++) {
      const row: THREE.Vector3[] = [];
      const R0 = ridge(i / NT);
      for (let j = 0; j <= NS; j++) row.push(slerpOn(o, r, R0, Cp, j / NS));
      P.push(row);
    }
    const under = (p: THREE.Vector3): THREE.Vector3 => p.clone().sub(o).normalize().multiplyScalar(-TH).add(p);
    const put = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color, outward: boolean): void => {
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      const cen = a.clone().add(b).add(c).divideScalar(3).sub(o);
      if ((n.dot(cen) > 0) === outward) m.tri(arr(a), arr(b), arr(c), col);
      else m.tri(arr(a), arr(c), arr(b), col);
    };
    for (let i = 0; i < NT; i++) {
      // Tile panels: chevron bands fanning from the pedestal, matt and gloss tiles alternating.
      const col = Math.floor(i / 2) % 2 ? C.tileMatt : C.tile;
      for (let j = 0; j < NS; j++) {
        const a = P[i]![j]!, b = P[i + 1]![j]!, c = P[i + 1]![j + 1]!, d = P[i]![j + 1]!;
        put(a, b, c, col, true);
        if (j < NS - 1 || d.distanceTo(c) > 0.01) put(a, c, d, col, true);
        // Ribbed concrete underside.
        const rib = (i + j) % 2 ? C.rib : C.rib.clone().multiplyScalar(0.92);
        put(under(a), under(b), under(c), rib, false);
        put(under(a), under(c), under(d), rib, false);
      }
    }
    // Thickness along the free (front) edge and the base edge.
    const strip = (pts: THREE.Vector3[]): void => {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k]!, b = pts[k + 1]!;
        m.quad2(arr(a), arr(b), arr(under(b)), arr(under(a)), C.tileMatt, C.rib);
      }
    };
    strip(P[NT]!);
    strip(P[0]!);
    // Glass wall hanging from the free edge, folded back to the podium.
    if (s.glass !== false) {
      const edgePts = P[NT]!;
      for (let k = 0; k < edgePts.length - 1; k++) {
        const e0 = under(edgePts[k]!), e1 = under(edgePts[k + 1]!);
        const g0 = v(e0.x, y0, e0.z + facing * (3 + (1 - k / NS) * 5));
        const g1 = v(e1.x, y0, e1.z + facing * (3 + (1 - (k + 1) / NS) * 5));
        if (g0.z * facing > s.zBack * facing) g0.z = s.zBack;
        const col = k % 2 ? C.glass : C.glassWarm;
        m.quad2(arr(e0), arr(e1), arr(g1), arr(g0), col, C.glass);
        // Mullion line down the middle of each fold.
        const mid0 = e0.clone().lerp(e1, 0.5), mid1 = g0.clone().lerp(g1, 0.5);
        const dx = (side * 0.12);
        m.quad2([mid0.x - dx, mid0.y, mid0.z - facing * 0.05], [mid0.x + dx, mid0.y, mid0.z - facing * 0.05], [mid1.x + dx, mid1.y, mid1.z - facing * 0.05], [mid1.x - dx, mid1.y, mid1.z - facing * 0.05], C.rib);
      }
    }
  }
}

/** Halls under the shells: plain masses that close the gaps between shells and podium. */
function hallMass(m: Mesher, x0: number, w: number, z0: number, z1: number, h: number): void {
  m.box(x0, PY, (z0 + z1) / 2, w, h, z1 - z0, C.hall, C.hall);
}

export interface OperaHouseInfo {
  /** Highest point above local ground (metres). */
  height: number;
  /** Footprint half-extents (x, z) including the steps. */
  halfX: number;
  halfZ: number;
}

/** The Opera House, origin at the podium centre at ground level, north = −z. */
export function buildOperaHouse(): { group: THREE.Group; info: OperaHouseInfo; triangles: number } {
  const m = new Mesher();

  // --- Podium: a broad platform on the point, faced in pinkish granite, with a dark plinth line.
  const ring: Array<[number, number]> = [[-56, 60], [56, 60], [56, -58], [34, -84], [-34, -84], [-56, -58]];
  m.gradient(0, PY, 0.15);
  m.walls(ring, 0, PY, C.podium);
  m.gradient(0, 1, 0);
  m.cap(ring, PY, C.podium.clone().multiplyScalar(1.04));
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i]!, [bx, bz] = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / len, nz = (bx - ax) / len;
    m.quad([ax + nx * 0.08, PY - 0.9, az + nz * 0.08], [bx + nx * 0.08, PY - 0.9, bz + nz * 0.08], [bx + nx * 0.08, PY - 0.4, bz + nz * 0.08], [ax + nx * 0.08, PY - 0.4, az + nz * 0.08], C.podiumDark);
  }
  // The Monumental Steps down to the forecourt (south), about 95 m wide. // VERIFY width
  const steps = 15, sx0 = -40, sx1 = 54;
  for (let k = 0; k < steps; k++) {
    const y = PY - ((k + 1) * PY) / steps;
    m.box((sx0 + sx1) / 2, 0, 60 + k * 1.9 + 0.95, sx1 - sx0, Math.max(0.05, y + PY / steps), 1.9, C.steps, k % 2 ? C.steps : C.steps.clone().multiplyScalar(0.97));
  }
  // Lower plinth for the Bennelong restaurant at the south-west corner.
  m.box(-49, 0, 64, 18, PY - 1.5, 26, C.podium, C.podium);

  // --- Halls (masses under the shells).
  hallMass(m, -25, 30, -60, 40, 13);
  hallMass(m, 26, 26, -56, 40, 12);

  // --- Concert Hall (west): three shells stacked like scales, stepping up to the north,
  // each tip rising just behind the ridge of the one in front; one small shell faces south.
  shell(m, { x0: -25, zTip: -82, h: 56, zSide: -66, hw: 22, zBack: -40 });
  shell(m, { x0: -25, zTip: -62, h: 49, zSide: -47, hw: 21, zBack: -16 });
  shell(m, { x0: -25, zTip: -38, h: 39, zSide: -25, hw: 19, zBack: 10 });
  shell(m, { x0: -25, zTip: 54, h: 26, zSide: 45, hw: 14, zBack: 16 });
  // --- Joan Sutherland Theatre (east), a little smaller.
  shell(m, { x0: 26, zTip: -76, h: 50, zSide: -61, hw: 20, zBack: -36 });
  shell(m, { x0: 26, zTip: -57, h: 44, zSide: -43, hw: 19, zBack: -14 });
  shell(m, { x0: 26, zTip: -34, h: 35, zSide: -22, hw: 17, zBack: 10 });
  shell(m, { x0: 26, zTip: 52, h: 23, zSide: 43, hw: 13, zBack: 16 });
  // --- Bennelong restaurant (south-west): two small shells back to back.
  shell(m, { x0: -49, zTip: 46, h: 15, zSide: 52, hw: 8, zBack: 74, y0: PY - 1.5 });
  shell(m, { x0: -49, zTip: 80, h: 10, zSide: 75, hw: 7, zBack: 58, y0: PY - 1.5 });

  const triangles = m.triangles;
  const group = new THREE.Group();
  group.name = 'opera-house';
  const mesh = m.build('opera-house');
  if (mesh) group.add(mesh);
  return { group, info: { height: PY + 58, halfX: 56, halfZ: 90 }, triangles };
}
