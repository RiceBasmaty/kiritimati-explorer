/**
 * Spatial index over the edges of a set of closed rings (or open polylines):
 * fast distance to the nearest edge and even-odd inside test, for terrain
 * generation where every node asks "how far am I from the coast?".
 */
import type { Ring } from '../geom';

export class EdgeIndex {
  /** Edges as [ax, ay, bx, by] in one flat array. */
  private readonly e: Float64Array;
  private readonly x0: number;
  private readonly y0: number;
  private readonly nx: number;
  private readonly ny: number;
  /** Per bucket: edge ids (CSR). */
  private readonly start: Uint32Array;
  private readonly ids: Uint32Array;
  readonly empty: boolean;

  constructor(
    shapes: readonly Ring[],
    private readonly cell = 32,
    closed = true,
  ) {
    const edges: number[] = [];
    for (const r of shapes) {
      const n = r.length;
      if (n < 4) continue;
      if (closed) for (let i = 0, j = n - 2; i < n; j = i, i += 2) edges.push(r[j]!, r[j + 1]!, r[i]!, r[i + 1]!);
      else for (let i = 2; i < n; i += 2) edges.push(r[i - 2]!, r[i - 1]!, r[i]!, r[i + 1]!);
    }
    this.e = Float64Array.from(edges);
    const m = edges.length / 4;
    this.empty = m === 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < edges.length; k += 2) {
      x0 = Math.min(x0, edges[k]!);
      x1 = Math.max(x1, edges[k]!);
      y0 = Math.min(y0, edges[k + 1]!);
      y1 = Math.max(y1, edges[k + 1]!);
    }
    if (this.empty) [x0, y0, x1, y1] = [0, 0, 0, 0];
    this.x0 = x0;
    this.y0 = y0;
    this.nx = Math.max(1, Math.ceil((x1 - x0) / cell) + 1);
    this.ny = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
    const counts = new Uint32Array(this.nx * this.ny + 1);
    const each = (k: number, f: (b: number) => void): void => {
      const ax = this.e[4 * k]!, ay = this.e[4 * k + 1]!, bx = this.e[4 * k + 2]!, by = this.e[4 * k + 3]!;
      const i0 = this.bx(Math.min(ax, bx)), i1 = this.bx(Math.max(ax, bx));
      const j0 = this.by(Math.min(ay, by)), j1 = this.by(Math.max(ay, by));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * this.nx + i);
    };
    for (let k = 0; k < m; k++) each(k, (b) => counts[b + 1]!++);
    for (let b = 0; b < this.nx * this.ny; b++) counts[b + 1]! += counts[b]!;
    this.start = counts.slice();
    this.ids = new Uint32Array(counts[this.nx * this.ny]!);
    const fill = counts.slice();
    for (let k = 0; k < m; k++) each(k, (b) => (this.ids[fill[b]!++] = k));
  }

  private bx(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
  }
  private by(y: number): number {
    return Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
  }

  /** Distance to the nearest edge, or `max` if none is closer. */
  dist(x: number, y: number, max = Infinity): number {
    if (this.empty) return max;
    // Distance from the point to the index box: buckets cannot be nearer than that.
    const outX = Math.max(0, this.x0 - x, x - (this.x0 + this.nx * this.cell));
    const outY = Math.max(0, this.y0 - y, y - (this.y0 + this.ny * this.cell));
    if (Math.hypot(outX, outY) >= max) return max;
    const ci = this.bx(x), cj = this.by(y);
    let best2 = max * max;
    const maxRing = Math.max(this.nx, this.ny);
    for (let ring = 0; ring <= maxRing; ring++) {
      // Every bucket in this ring is at least (ring − 1) cells away.
      const minD = Math.max(0, ring - 1) * this.cell;
      if (minD * minD >= best2 && ring > 0) break;
      const i0 = ci - ring, i1 = ci + ring, j0 = cj - ring, j1 = cj + ring;
      for (let j = j0; j <= j1; j++) {
        if (j < 0 || j >= this.ny) continue;
        const edgeRow = j === j0 || j === j1;
        for (let i = i0; i <= i1; i += edgeRow ? 1 : i1 - i0 || 1) {
          if (i < 0 || i >= this.nx) continue;
          const b = j * this.nx + i;
          for (let p = this.start[b]!; p < this.start[b + 1]!; p++) {
            const k = this.ids[p]! * 4;
            const d2 = seg2(x, y, this.e[k]!, this.e[k + 1]!, this.e[k + 2]!, this.e[k + 3]!);
            if (d2 < best2) best2 = d2;
          }
        }
      }
    }
    return Math.sqrt(best2);
  }

  /** Even-odd inside test over all rings (holes count as outside). Closed rings only. */
  inside(x: number, y: number): boolean {
    if (this.empty) return false;
    const j = Math.floor((y - this.y0) / this.cell);
    if (j < 0 || j >= this.ny || x < this.x0 - 1 || x > this.x0 + this.nx * this.cell) return false;
    // Cast a ray towards +x through this bucket row; count each crossing once, in the bucket
    // that contains the crossing point.
    let inside = false;
    for (let i = Math.max(0, this.bx(x)); i < this.nx; i++) {
      const b = j * this.nx + i, bx0 = this.x0 + i * this.cell, bx1 = bx0 + this.cell;
      for (let p = this.start[b]!; p < this.start[b + 1]!; p++) {
        const k = this.ids[p]! * 4;
        const ax = this.e[k]!, ay = this.e[k + 1]!, cx = this.e[k + 2]!, cy = this.e[k + 3]!;
        if (ay > y === cy > y) continue;
        const xc = ((cx - ax) * (y - ay)) / (cy - ay) + ax;
        if (xc <= x) continue;
        const owner = Math.min(this.nx - 1, Math.max(0, Math.floor((xc - this.x0) / this.cell)));
        if (owner !== i) continue;
        if (xc < bx0 - 1e-9 || xc > bx1 + 1e-9) continue;
        inside = !inside;
      }
    }
    return inside;
  }
}

function seg2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l = dx * dx + dy * dy;
  let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - ax - t * dx, ey = py - ay - t * dy;
  return ex * ex + ey * ey;
}
