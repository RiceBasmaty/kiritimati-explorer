/**
 * 2D (x/z) colliders for land. Islands describe their coastline once as a
 * polygon; the same data builds the mesh and the collider, so they can never
 * drift apart.
 */

export interface CircleCollider {
  kind: 'circle';
  x: number;
  z: number;
  r: number;
}

/** Simple (non-self-intersecting) polygon, any winding, concave allowed. */
export interface PolygonCollider {
  kind: 'polygon';
  points: ReadonlyArray<readonly [number, number]>;
  /** Cached bounds for cheap rejection. Computed by `polygonCollider`. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type Collider = CircleCollider | PolygonCollider;

export interface Hit {
  /** Unit normal pointing out of the collider (direction to push). */
  nx: number;
  nz: number;
  depth: number;
}

export function circleCollider(x: number, z: number, r: number): CircleCollider {
  return { kind: 'circle', x, z, r };
}

export function polygonCollider(points: ReadonlyArray<readonly [number, number]>, offsetX = 0, offsetZ = 0): PolygonCollider {
  if (points.length < 3) throw new Error('polygonCollider needs at least 3 points');
  const pts = points.map(([x, z]) => [x + offsetX, z + offsetZ] as const);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { kind: 'polygon', points: pts, minX, maxX, minZ, maxZ };
}

export function pointInPolygon(x: number, z: number, pts: PolygonCollider['points']): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Closest point on the polygon outline to (x, z). */
function closestOnOutline(x: number, z: number, pts: PolygonCollider['points']): { px: number; pz: number; d2: number } {
  let best = { px: x, pz: z, d2: Infinity };
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[j]!;
    const [bx, bz] = pts[i]!;
    const ex = bx - ax;
    const ez = bz - az;
    const len2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2));
    const px = ax + ex * t;
    const pz = az + ez * t;
    const d2 = (x - px) ** 2 + (z - pz) ** 2;
    if (d2 < best.d2) best = { px, pz, d2 };
  }
  return best;
}

/** Resolve a circle of radius `r` at (x, z) against a collider. Null if not touching. */
export function resolveCircleAgainst(c: Collider, x: number, z: number, r: number): Hit | null {
  if (c.kind === 'circle') {
    const dx = x - c.x;
    const dz = z - c.z;
    const d = Math.hypot(dx, dz);
    const min = c.r + r;
    if (d >= min) return null;
    if (d < 1e-6) return { nx: 1, nz: 0, depth: min };
    return { nx: dx / d, nz: dz / d, depth: min - d };
  }

  if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) return null;
  const inside = pointInPolygon(x, z, c.points);
  const { px, pz, d2 } = closestOnOutline(x, z, c.points);
  const d = Math.sqrt(d2);
  if (!inside && d >= r) return null;
  if (d < 1e-6) return null; // exactly on the edge: no stable normal, next step resolves it
  // Outside: push away from the edge. Inside: push toward (and past) the edge.
  const sign = inside ? -1 : 1;
  return { nx: (sign * (x - px)) / d, nz: (sign * (z - pz)) / d, depth: inside ? d + r : r - d };
}
