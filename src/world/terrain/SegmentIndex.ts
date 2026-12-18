/**
 * Nearest point on a set of polylines, with which side of the line a point is
 * on and how far along the line it lies: for river valleys, road paint (signed
 * distance across a road) and road profiles. Segments are bucketed on a grid.
 */
export interface SegmentHit {
  /** Polyline index. */
  line: number;
  /** Segment index within the polyline (from vertex `seg` to `seg + 1`). */
  seg: number;
  /** Position along the segment, 0..1. */
  t: number;
  /** Distance to the line. */
  d: number;
  /** +1 left of the direction of travel (x east, y south), −1 right. */
  side: number;
  /** Distance along the polyline from its first vertex. */
  along: number;
}

export class SegmentIndex {
  readonly empty: boolean;
  private readonly cell: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly w: number;
  private readonly h: number;
  private readonly buckets: Map<number, number[]> = new Map();
  /** Flat segment table: line, seg, ax, ay, bx, by, alongAtA. */
  private readonly segs: number[] = [];
  readonly lines: ReadonlyArray<ArrayLike<number>>;

  constructor(lines: ReadonlyArray<ArrayLike<number>>, cell = 32) {
    this.lines = lines;
    this.cell = cell;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of lines)
      for (let i = 0; i < l.length; i += 2) {
        x0 = Math.min(x0, l[i]!);
        x1 = Math.max(x1, l[i]!);
        y0 = Math.min(y0, l[i + 1]!);
        y1 = Math.max(y1, l[i + 1]!);
      }
    this.empty = !Number.isFinite(x0);
    this.x0 = this.empty ? 0 : x0;
    this.y0 = this.empty ? 0 : y0;
    this.w = this.empty ? 0 : Math.floor((x1 - x0) / cell) + 1;
    this.h = this.empty ? 0 : Math.floor((y1 - y0) / cell) + 1;
    lines.forEach((l, li) => {
      let along = 0;
      for (let i = 0; i + 3 < l.length; i += 2) {
        const ax = l[i]!, ay = l[i + 1]!, bx = l[i + 2]!, by = l[i + 3]!;
        const k = this.segs.length / 7;
        this.segs.push(li, i / 2, ax, ay, bx, by, along);
        along += Math.hypot(bx - ax, by - ay);
        const ci0 = Math.floor((Math.min(ax, bx) - this.x0) / cell), ci1 = Math.floor((Math.max(ax, bx) - this.x0) / cell);
        const cj0 = Math.floor((Math.min(ay, by) - this.y0) / cell), cj1 = Math.floor((Math.max(ay, by) - this.y0) / cell);
        for (let cj = cj0; cj <= cj1; cj++)
          for (let ci = ci0; ci <= ci1; ci++) {
            const key = cj * this.w + ci;
            let b = this.buckets.get(key);
            if (!b) this.buckets.set(key, (b = []));
            b.push(k);
          }
      }
    });
  }

  /** The nearest segment of each polyline within `max` metres. */
  nearestPerLine(x: number, y: number, max: number, out: Map<number, SegmentHit> = new Map()): Map<number, SegmentHit> {
    out.clear();
    if (this.empty) return out;
    const c = this.cell;
    const ci0 = Math.max(0, Math.floor((x - max - this.x0) / c)), ci1 = Math.min(this.w - 1, Math.floor((x + max - this.x0) / c));
    const cj0 = Math.max(0, Math.floor((y - max - this.y0) / c)), cj1 = Math.min(this.h - 1, Math.floor((y + max - this.y0) / c));
    const s = this.segs, max2 = max * max;
    for (let cj = cj0; cj <= cj1; cj++)
      for (let ci = ci0; ci <= ci1; ci++) {
        const b = this.buckets.get(cj * this.w + ci);
        if (!b) continue;
        for (const k of b) {
          const o = k * 7, ax = s[o + 2]!, ay = s[o + 3]!, bx = s[o + 4]!, by = s[o + 5]!;
          const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
          let t = L2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = x - ax - t * dx, py = y - ay - t * dy, d2 = px * px + py * py;
          if (d2 >= max2) continue;
          const line = s[o]!, prev = out.get(line);
          if (prev && prev.d * prev.d <= d2) continue;
          const cross = dx * (y - ay) - dy * (x - ax);
          out.set(line, { line, seg: s[o + 1]!, t, d: Math.sqrt(d2), side: cross < 0 ? 1 : -1, along: s[o + 6]! + t * Math.sqrt(L2) });
        }
      }
    return out;
  }

  /** Nearest segment within `max` metres, or null. */
  nearest(x: number, y: number, max: number): SegmentHit | null {
    if (this.empty) return null;
    const c = this.cell;
    const ci0 = Math.max(0, Math.floor((x - max - this.x0) / c)), ci1 = Math.min(this.w - 1, Math.floor((x + max - this.x0) / c));
    const cj0 = Math.max(0, Math.floor((y - max - this.y0) / c)), cj1 = Math.min(this.h - 1, Math.floor((y + max - this.y0) / c));
    if (ci0 > ci1 || cj0 > cj1) return null;
    let best = max * max, hit: SegmentHit | null = null;
    const s = this.segs;
    for (let cj = cj0; cj <= cj1; cj++)
      for (let ci = ci0; ci <= ci1; ci++) {
        const b = this.buckets.get(cj * this.w + ci);
        if (!b) continue;
        for (const k of b) {
          const o = k * 7, ax = s[o + 2]!, ay = s[o + 3]!, bx = s[o + 4]!, by = s[o + 5]!;
          const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
          let t = L2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = x - ax - t * dx, py = y - ay - t * dy, d2 = px * px + py * py;
          if (d2 >= best) continue;
          best = d2;
          // Left of travel with x east, y south: cross(dir, p) < 0.
          const cross = dx * (y - ay) - dy * (x - ax);
          hit = { line: s[o]!, seg: s[o + 1]!, t, d: Math.sqrt(d2), side: cross < 0 ? 1 : -1, along: s[o + 6]! + t * Math.sqrt(L2) };
        }
      }
    return hit;
  }
}
