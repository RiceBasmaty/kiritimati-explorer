/** 2D coastline polygon helpers (authoring frame: x east, z south-positive). */

export type Polygon = ReadonlyArray<readonly [number, number]>;

/** Rotate polygon points about the origin by a compass angle (clockwise, radians). */
export function rotatePolygon(points: Polygon, angle: number): Array<[number, number]> {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map(([x, z]) => [x * c - z * s, x * s + z * c]);
}

/** Even-odd point-in-polygon test. */
export function insidePolygon(x: number, z: number, pts: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (x, z) to the polygon outline. */
export function distanceToOutline(x: number, z: number, pts: Polygon): number {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[j]!;
    const [bx, bz] = pts[i]!;
    const ex = bx - ax;
    const ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    const d = (x - ax - ex * t) ** 2 + (z - az - ez * t) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Signed distance to a union of polygons: positive inland, negative at sea. */
export function signedDistance(x: number, z: number, polys: readonly Polygon[]): number {
  let inside = false;
  let d = Infinity;
  for (const p of polys) {
    if (insidePolygon(x, z, p)) inside = true;
    d = Math.min(d, distanceToOutline(x, z, p));
  }
  return inside ? d : -d;
}
