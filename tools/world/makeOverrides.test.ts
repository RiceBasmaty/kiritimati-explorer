/**
 * One-off generator for docs/world/world-overrides.json (map v2 fixes). Run:
 *   npx vitest run tools/world/makeOverrides.test.ts
 * It prints the computed entries to tools/world/out/overrides.generated.json; the
 * reviewed result is committed by hand as docs/world/world-overrides.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { WorldCoords } from '../../src/world/coords';
import type { RawWorld } from '../../src/world/data/format';
import { splitWorld } from '../../src/world/data/split';
import { EdgeIndex } from '../../src/world/terrain/EdgeIndex';

const w = JSON.parse(readFileSync('docs/world/world.json', 'utf8')) as RawWorld;
const coords = new WorldCoords(splitWorld(w, 't').index.places as never);
const map = (id: string) => coords.maps.find((m) => m.place.id === id)!;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Fiordland: real cliff coast, peaks stay. VERIFY box. */
const fiordland = (lat: number, lon: number) => lat < -44.5 && lat > -46.3 && lon < 168.25;

it('overrides', () => {
  const out: Record<string, unknown[]> = { stops: [], peaks: [], roads: [], routes: [], coastCliffs: [], coastBeaches: [] };
  const nz = w.places.find((p) => p.id === 'nz')!;
  const coast = new EdgeIndex(nz.land.flatMap((p) => p), 32);
  const lakes = nz.lakes.map((p) => new EdgeIndex(p, 32));
  const inAnyLake = (x: number, y: number) => lakes.some((L) => L.inside(x, y));

  // Tekapo: in world.json v2 the lake polygon runs on south as one thin sliver (the canal and
  // hydro-lake chain), so its "southern shore" is the shore beside the old stop, where the lake
  // narrows at its outlet. Take the nearest dry point 30 m from the water on the south-east side.
  {
    const s = nz.stops.find((q) => q.name === 'Lake Tekapo')!;
    let best: [number, number] | null = null, bd = Infinity;
    for (let r = 10; r < 200; r += 2)
      for (let a = 0; a < 360; a += 3) {
        const x = s.x + Math.sin((a * Math.PI) / 180) * r, y = s.y - Math.cos((a * Math.PI) / 180) * r;
        if (a < 90 || a > 180) continue; // east to south
        if (inAnyLake(x, y) || lakes[3]!.dist(x, y, 60) < 30 || !coast.inside(x, y)) continue;
        if (r < bd) [best, bd] = [[x, y], r];
      }
    const [x, y] = best!;
    const r = map('nz').inverse(x, y);
    out.stops!.push({ place: 'nz', name: 'Lake Tekapo', x: r1(x), y: r1(y), lat: r4(r.lat), lon: r4(r.lon), reason: `Centre was inside the lake. Moved ${Math.round(bd)} m to the south-east shore, 30 m from the water, where the lake narrows at its outlet (the township). In v2 the lake polygon continues south as one thin canal and hydro-lake chain, so this is the southern shore of Lake Tekapo itself.` });
  }

  // Peaks: up to 60 m inland, along the gradient of the coast distance. Not in Fiordland (real cliffs).
  for (const k of nz.peaks) {
    const d0 = coast.dist(k.x, k.y, 5000);
    const atCoast = k.gameM * Math.max(0, 1 - d0 / k.radius) ** 1.5;
    if (atCoast <= 3) continue;
    const real = map('nz').inverse(k.x, k.y);
    if (fiordland(real.lat, real.lon)) continue;
    let x = k.x, y = k.y, moved = 0;
    while (moved < 60) {
      const e = 4, gx = coast.dist(x + e, y, 5000) - coast.dist(x - e, y, 5000), gy = coast.dist(x, y + e, 5000) - coast.dist(x, y - e, 5000);
      const g = Math.hypot(gx, gy);
      if (g < 1e-6) break;
      const nx = x + (gx / g) * 5, ny = y + (gy / g) * 5;
      if (!coast.inside(nx, ny) || inAnyLake(nx, ny)) break;
      x = nx; y = ny; moved += 5;
    }
    const d1 = coast.dist(x, y, 5000);
    if (d1 - d0 < 5) continue;
    out.peaks!.push({ place: 'nz', from: { x: k.x, y: k.y }, to: { x: Math.round(x), y: Math.round(y) }, reason: `${k.realM} m peak at ${r4(real.lat)}, ${r4(real.lon)}: its cone reached the sea ${Math.round(atCoast)} m high (${Math.round(d0)} m from the coast). Moved ${Math.round(Math.hypot(x - k.x, y - k.y))} m inland (now ${Math.round(d1)} m from the coast). Not a Fiordland cliff coast.` });
  }

  // Roads through lakes: replace each run inside a lake by a path along the shore, 25 m out.
  const bridges: string[] = [], runs: string[] = [];
  // Names only where the stop next to the lake makes them certain.
  const lakeName: Record<number, string> = { 1: 'Lake Wakatipu', 3: 'Lake Tekapo', 5: 'Lake Pukaki' };
  const detour = (line: number[], k: number): number[] => {
    const L = lakes[k]!, ring = nz.lakes[k]![0]!;
    const CLEAR = 24, C = 5;
    const n = ring.length / 2;
    // Densify the line so short crossings between vertices are found.
    const pts: Array<[number, number]> = [];
    for (let i = 0; i + 2 < line.length; i += 2) {
      const ax = line[i]!, ay = line[i + 1]!, bx = line[i + 2]!, by = line[i + 3]!;
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
      for (let s = 0; s < m; s++) pts.push([ax + ((bx - ax) * s) / m, ay + ((by - ay) * s) / m]);
    }
    pts.push([line[line.length - 2]!, line[line.length - 1]!]);
    const wet = (p: [number, number]) => L.inside(p[0], p[1]) || L.dist(p[0], p[1], 20) < 12;
    // Shortest path on a 5 m grid that stays at least CLEAR m from this lake (and out of every lake and the sea),
    // from the last dry point before a wet run to the first dry point after it. It hugs the shore at that distance.
    const around = (a: [number, number], b: [number, number]): Array<[number, number]> => {
      let x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]!); x1 = Math.max(x1, ring[i]!); y0 = Math.min(y0, ring[i + 1]!); y1 = Math.max(y1, ring[i + 1]!); }
      x0 -= 200; y0 -= 200; x1 += 200; y1 += 200;
      const W = Math.ceil((x1 - x0) / C) + 1, H = Math.ceil((y1 - y0) / C) + 1;
      const cell = (p: [number, number]) => Math.round((p[0] - x0) / C) + Math.round((p[1] - y0) / C) * W;
      const blocked = new Uint8Array(W * H);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const x = x0 + i * C, y = y0 + j * C;
        blocked[i + j * W] = L.inside(x, y) || L.dist(x, y, CLEAR + 1) < CLEAR || inAnyLake(x, y) || !coast.inside(x, y) ? 1 : 0;
      }
      const s0 = cell(a), g = cell(b);
      for (const c of [s0, g]) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (!L.inside(x0 + ((c % W) + di) * C, y0 + (Math.floor(c / W) + dj) * C)) blocked[c + di + dj * W] = 0;
      const dist = new Float64Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1);
      const heap: Array<[number, number]> = [[0, s0]]; dist[s0] = 0;
      const push = (e: [number, number]) => { heap.push(e); let k = heap.length - 1; while (k) { const q = (k - 1) >> 1; if (heap[q]![0] <= e[0]) break; heap[k] = heap[q]!; k = q; } heap[k] = e; };
      const pop = () => { const top = heap[0]!, last = heap.pop()!; if (heap.length) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++; if (heap[c]![0] >= last[0]) break; heap[k] = heap[c]!; k = c; } heap[k] = last; } return top; };
      while (heap.length) {
        const [d, c] = pop();
        if (d > dist[c]! || c === g) { if (c === g) break; continue; }
        const ci = c % W, cj = (c - ci) / W;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
          const n = ni + nj * W; if (blocked[n]) continue;
          const nd = d + Math.hypot(di, dj) * C;
          if (nd < dist[n]!) { dist[n] = nd; from[n] = c; push([nd, n]); }
        }
      }
      const direct = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (from[g] === -1 || dist[g]! > 5 * direct) {
        if (direct < 120) { bridges.push(`${Math.round(direct)} m at ${Math.round(a[0])},${Math.round(a[1])}`); return [a, b]; }
        throw new Error(`no shore path around lake ${k} from ${a} to ${b}`);
      }
      let path: Array<[number, number]> = [];
      for (let c = g; c !== -1; c = from[c]!) path.push([x0 + (c % W) * C, y0 + Math.floor(c / W) * C]);
      path.reverse();
      // Chaikin ×3, keeping the end points.
      for (let it = 0; it < 3; it++) {
        const q: Array<[number, number]> = [path[0]!];
        for (let i = 0; i + 1 < path.length; i++) { const [p0, p1] = [path[i]!, path[i + 1]!]; q.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]], [0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]); }
        q.push(path[path.length - 1]!); path = q;
      }
      return path;
    };
    const result: Array<[number, number]> = [];
    let i = 0, since = 0;
    while (i < pts.length) {
      if (!wet(pts[i]!)) { result.push(pts[i]!); since++; i++; continue; }
      let j = i; while (j < pts.length && wet(pts[j]!)) j++;
      // Leave and rejoin the old road about 30 m before and after the water, so the detour bends gently.
      for (let back = Math.min(8, since - 1); back > 0; back--) result.pop();
      for (let more = 0; more < 8 && j < pts.length - 1; more++) { j++; while (j < pts.length && wet(pts[j]!)) j++; }
      since = 0;
      if (!result.length) result.push(pts[i]!); // a line that starts in the water keeps its end (a junction on a bridge)
      const a = result[result.length - 1]!, b = pts[Math.min(j, pts.length - 1)]!;
      if (j >= pts.length) { result.push(...around(a, b).slice(1)); break; }
      const rep = around(a, b);
      let ol = 0; for (let q = i; q < j && q + 1 < pts.length; q++) ol += Math.hypot(pts[q + 1]![0] - pts[q]![0], pts[q + 1]![1] - pts[q]![1]);
      let nl = 0; for (let q = 1; q < rep.length; q++) nl += Math.hypot(rep[q]![0] - rep[q - 1]![0], rep[q]![1] - rep[q - 1]![1]);
      runs.push(`lake ${k} pts ${i}-${j} at ${a.map(Math.round)} → ${b.map(Math.round)}: ${Math.round(ol)} m → ${Math.round(nl)} m`);
      result.push(...rep.slice(1, -1));
      i = j;
    }
    // Where the shore path meets the old road it can double back: drop such corners while the shortcut stays clear of the water.
    const clear = (p: [number, number], q: [number, number]) => {
      const m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3));
      for (let s = 0; s <= m; s++) { const x = p[0] + ((q[0] - p[0]) * s) / m, y = p[1] + ((q[1] - p[1]) * s) / m; if (L.inside(x, y) || L.dist(x, y, 30) < CLEAR - 6) return false; }
      return true;
    };
    for (let q = 1; q + 1 < result.length; q++) {
      const [p0, p1, p2] = [result[q - 1]!, result[q]!, result[q + 1]!];
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], vx = p2[0] - p1[0], vy = p2[1] - p1[1];
      if ((ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1) < 0.5 && L.dist(p1[0], p1[1], 80) < 60 && clear(p0, p2)) { result.splice(q, 1); q = Math.max(0, q - 2); }
    }
    // Thin to every ~12 m.
    const thin: number[] = [];
    let last: [number, number] | null = null;
    result.forEach((p, q) => { if (!last || q === result.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 12) { thin.push(Math.round(p[0]), Math.round(p[1])); last = p; } });
    return thin;
  };
  nz.roads.forEach((line, ri) => {
    let changed = line;
    const crossed: string[] = [];
    lakes.forEach((L, k) => {
      let hit = false;
      for (let i = 0; i + 2 < changed.length && !hit; i += 2) for (let s = 0; s <= 10; s++) { const x = changed[i]! + (changed[i + 2]! - changed[i]!) * s / 10, y = changed[i + 1]! + (changed[i + 3]! - changed[i + 1]!) * s / 10; if (L.inside(x, y)) { hit = true; break; } }
      if (hit) { changed = detour(changed, k); const r = nz.lakes[k]![0]!; let cx = 0, cy = 0; for (let i = 0; i < r.length; i += 2) { cx += r[i]!; cy += r[i + 1]!; } const ll = map('nz').inverse(cx / (r.length / 2), cy / (r.length / 2)); crossed.push(`lake ${k} (${lakeName[k] ?? 'unnamed'}, centre ${r4(ll.lat)}, ${r4(ll.lon)})`); }
    });
    const b = bridges.splice(0);
    const keep = b.length ? ` Kept as a bridge where the way round would be over 5 times longer (real road bridges over the Tekapo outlet and canal, VERIFY): ${b.join('; ')}.` : '';
    if (changed !== line) out.roads!.push({ place: 'nz', index: ri, line: changed, reason: `Ran through ${crossed.join(' and ')}. Rerouted along the shore, at least 24 m from the water, joining the old road about 30 m either side.${keep}` });
  });

  // Test routes through lakes: same detour, in world coordinates.
  for (const t of w.testRoutes) {
    if (t.mode === 'boat') continue;
    const p = w.places.find((q) => q.id === (t.id === 'south' ? 'nz' : ''));
    if (!p) continue;
    // Densify to 4 m, then splice the matching stretch of a rerouted road over every run that left the roads.
    const before = t.path.flatMap(([x, y]) => [x - p.x, y - p.y]);
    const pts: Array<[number, number]> = [];
    for (let i = 0; i + 2 < before.length; i += 2) {
      const ax = before[i]!, ay = before[i + 1]!, bx = before[i + 2]!, by = before[i + 3]!;
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
      for (let s = 0; s < m; s++) pts.push([ax + ((bx - ax) * s) / m, ay + ((by - ay) * s) / m]);
    }
    pts.push([before[before.length - 2]!, before[before.length - 1]!]);
    const newLines = out.roads!.map((r) => r.line);
    const project = (l: number[], x: number, y: number) => {
      let best = { d: Infinity, s: 0, x: 0, y: 0 }, acc = 0;
      for (let q = 2; q < l.length; q += 2) {
        const ax = l[q - 2]!, ay = l[q - 1]!, dx = l[q]! - ax, dy = l[q + 1]! - ay, len = Math.hypot(dx, dy);
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len || 1)));
        const px = ax + dx * u, py = ay + dy * u, d = Math.hypot(px - x, py - y);
        if (d < best.d) best = { d, s: acc + u * len, x: px, y: py };
        acc += len;
      }
      return best;
    };
    const sub = (l: number[], s0: number, s1: number): Array<[number, number]> => {
      const fwd = s1 >= s0, lo = Math.min(s0, s1), hi = Math.max(s0, s1), o: Array<[number, number]> = [];
      let acc = 0;
      for (let q = 2; q < l.length; q += 2) { acc += Math.hypot(l[q]! - l[q - 2]!, l[q + 1]! - l[q - 1]!); if (acc > lo && acc < hi) o.push([l[q]!, l[q + 1]!]); }
      return fwd ? o : o.reverse();
    };
    const covered = (q: [number, number]) => newLines.some((l) => project(l, q[0], q[1]).d < 6) || nz.roads.some((l, i) => !out.roads!.some((r) => r.index === i) && project(l, q[0], q[1]).d < 6);
    const outPts: Array<[number, number]> = [];
    let changed = false;
    for (let i = 0; i < pts.length; ) {
      if (covered(pts[i]!)) { outPts.push(pts[i]!); i++; continue; }
      let j = i; while (j < pts.length && !covered(pts[j]!)) j++;
      const A = outPts[outPts.length - 1], B = pts[j];
      let spliced = false;
      if (A && B) for (const l of newLines) {
        const pa = project(l, A[0], A[1]), pb = project(l, B[0], B[1]);
        if (pa.d < 6 && pb.d < 6) { outPts.push(...sub(l, pa.s, pb.s)); spliced = true; changed = true; break; }
      }
      if (!spliced) for (let q = i; q < j; q++) outPts.push(pts[q]!);
      i = j;
    }
    // Thin back to the original spacing: keep a point every ~50 m, and every corner of the spliced roads.
    const local: number[] = [];
    let last: [number, number] | null = null;
    outPts.forEach((q, n) => {
      const nx = outPts[n + 1], pv = outPts[n - 1];
      const turn = nx && pv ? Math.abs(Math.atan2(nx[1] - q[1], nx[0] - q[0]) - Math.atan2(q[1] - pv[1], q[0] - pv[0])) : 0;
      if (!last || !nx || Math.hypot(q[0] - last[0], q[1] - last[1]) > 50 || (turn > 0.05 && turn < 6.23 && Math.hypot(q[0] - last[0], q[1] - last[1]) > 8)) { local.push(q[0], q[1]); last = q; }
    });
    if (changed) {
      const path: Array<[number, number]> = [];
      for (let i = 0; i < local.length; i += 2) path.push([local[i]! + p.x, local[i + 1]! + p.y]);
      const len = (q: Array<[number, number]>) => q.reduce((s, v, i) => (i ? s + Math.hypot(v[0] - q[i - 1]![0], v[1] - q[i - 1]![1]) : 0), 0);
      out.routes!.push({ id: t.id, path, reason: `Followed the old road through a lake. Now follows the shore road. Length ${Math.round(len(t.path))} → ${Math.round(len(path))} m: the target time should grow by ${((len(path) - len(t.path)) / t.speed).toFixed(1)} s (map v3).` });
    }
  }

  // Cliff coasts (lat/lon boxes → place-local rings). Heights are real cliff heights ^ 0.62.
  const box = (id: string, lat0: number, lat1: number, lon0: number, lon1: number): number[] => {
    const m = map(id), ring: number[] = [];
    const edge = (a: [number, number], b: [number, number]) => { for (let s = 0; s < 12; s++) { const [x, y] = m.forward(a[0] + (b[0] - a[0]) * s / 12, a[1] + (b[1] - a[1]) * s / 12); ring.push(Math.round(x), Math.round(y)); } };
    edge([lat0, lon0], [lat0, lon1]); edge([lat0, lon1], [lat1, lon1]); edge([lat1, lon1], [lat1, lon0]); edge([lat1, lon0], [lat0, lon0]);
    return ring;
  };
  out.coastCliffs!.push(
    { place: 'nz', name: 'Fiordland', ring: box('nz', -44.5, -46.3, 166.3, 168.25), height: 24, strength: 1, reason: 'Fiordland coast: fiord walls and sea cliffs of 300 m and more (300^0.62 ≈ 34; kept at 24 so the coast stays readable). VERIFY box.' },
    { place: 'nz', name: 'West Coast bluffs', ring: box('nz', -40.9, -44.5, 167.0, 171.9), height: 9, strength: 0.45, reason: 'West Coast: headlands and bluffs of 30–60 m (Punakaiki, Cape Foulwind) between long beaches, so cliffs are mixed with beaches. VERIFY box.' },
    { place: 'norfolk', name: 'Norfolk cliffs', ring: box('norfolk', -28.98, -29.15, 167.88, 168.02), height: 16, strength: 1, reason: 'Norfolk is ringed by 60–100 m basalt cliffs (100^0.62 ≈ 17), except the bays below. VERIFY.' },
  );
  for (const [name, lat, lon, r, why] of [
    ['Kingston and Emily Bay', -29.057, 167.957, 70, 'Low shore with the pier, Emily Bay and Slaughter Bay beaches.'],
    ['Cascade Bay', -29.018, 167.972, 35, 'The landing jetty below the cliffs.'],
    ['Anson Bay', -29.012, 167.928, 30, 'A sand beach below the cliffs.'],
  ] as const) {
    const [x, y] = map('norfolk').forward(lat, lon);
    out.coastBeaches!.push({ place: 'norfolk', name, x: Math.round(x), y: Math.round(y), r, reason: `${why} VERIFY position.` });
  }
  mkdirSync('tools/world/out', { recursive: true });
  writeFileSync('tools/world/out/overrides.generated.json', JSON.stringify(out, null, 1));
  writeFileSync('tools/world/out/runs.txt', runs.join('\n'));
}, 120000);
