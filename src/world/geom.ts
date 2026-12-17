/**
 * 2D geometry on flat rings `[x0, y0, x1, y1, …]` (not closed), as stored in
 * world.json. Pure functions, shared by the build-time validator, the chart,
 * terrain generation (in a worker) and the tests.
 */

export type Ring = ArrayLike<number>;
/** `[outer, hole, …]` */
export type Polygon = readonly Ring[];

/** Even-odd test of one ring. */
export function inRing(x: number, y: number, r: Ring): boolean {
  let inside = false;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = r[i]!, yi = r[i + 1]!, xj = r[j]!, yj = r[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and outside every hole. */
export function inPolygon(x: number, y: number, p: Polygon): boolean {
  if (!p[0] || !inRing(x, y, p[0])) return false;
  for (let k = 1; k < p.length; k++) if (inRing(x, y, p[k]!)) return false;
  return true;
}

/** Squared distance from a point to segment a–b. */
export function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l = dx * dx + dy * dy;
  let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - ax - t * dx, ey = py - ay - t * dy;
  return ex * ex + ey * ey;
}

/** Distance from a point to a ring's edges. */
export function ringDist(x: number, y: number, r: Ring): number {
  let m = Infinity;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) m = Math.min(m, segDist2(x, y, r[j]!, r[j + 1]!, r[i]!, r[i + 1]!));
  return Math.sqrt(m);
}

/** Distance from a point to an open polyline. */
export function lineDist(x: number, y: number, l: Ring): number {
  let m = Infinity;
  for (let i = 2; i < l.length; i += 2) m = Math.min(m, segDist2(x, y, l[i - 2]!, l[i - 1]!, l[i]!, l[i + 1]!));
  return Math.sqrt(m);
}

/** Signed area (positive = counter-clockwise in x-right, y-up; here y is south, so positive = clockwise on screen). */
export function ringArea(r: Ring): number {
  let s = 0;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) s += r[j]! * r[i + 1]! - r[i]! * r[j + 1]!;
  return s / 2;
}

/** Length of an open polyline. */
export function lineLength(l: Ring): number {
  let s = 0;
  for (let i = 2; i < l.length; i += 2) s += Math.hypot(l[i]! - l[i - 2]!, l[i + 1]! - l[i - 1]!);
  return s;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function ringBox(r: Ring, out: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }): Box {
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i]!, y = r[i + 1]!;
    if (x < out.x0) out.x0 = x;
    if (x > out.x1) out.x1 = x;
    if (y < out.y0) out.y0 = y;
    if (y > out.y1) out.y1 = y;
  }
  return out;
}

/**
 * Douglas–Peucker on a closed ring: keeps the shape within `tol` metres.
 * Rings that would collapse below three points are returned as they are.
 */
export function simplifyRing(r: Ring, tol: number): number[] {
  const n = r.length / 2;
  if (n <= 4) return Array.from(r);
  // Split at the point farthest from the first, so the closed ring has two stable anchors.
  let far = 0, best = -1;
  for (let i = 1; i < n; i++) {
    const d = (r[2 * i]! - r[0]!) ** 2 + (r[2 * i + 1]! - r[1]!) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n + 1);
  keep[0] = keep[far] = keep[n] = 1;
  const px = (i: number): number => r[2 * (i % n)]!;
  const py = (i: number): number => r[2 * (i % n) + 1]!;
  const t2 = tol * tol;
  const stack: Array<[number, number]> = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let idx = -1, max = t2;
    for (let i = a + 1; i < b; i++) {
      const d = segDist2(px(i), py(i), px(a), py(a), px(b), py(b));
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(r[2 * i]!, r[2 * i + 1]!);
  return out.length >= 6 ? out : Array.from(r);
}
