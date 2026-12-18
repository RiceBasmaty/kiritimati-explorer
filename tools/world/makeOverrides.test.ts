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
  const detour = (line: number[], k: number): number[] => {
    const L = lakes[k]!, ring = nz.lakes[k]![0]!;
    const n = ring.length / 2;
    // Densify the line so short crossings between vertices are found.
    const pts: Array<[number, number]> = [];
    for (let i = 0; i + 2 < line.length; i += 2) {
      const ax = line[i]!, ay = line[i + 1]!, bx = line[i + 2]!, by = line[i + 3]!;
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
      for (let s = 0; s < m; s++) pts.push([ax + ((bx - ax) * s) / m, ay + ((by - ay) * s) / m]);
    }
    pts.push([line[line.length - 2]!, line[line.length - 1]!]);
    const wet = (p: [number, number]) => L.inside(p[0], p[1]) || L.dist(p[0], p[1], 30) < 20;
    const nearest = (x: number, y: number) => { let b = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = Math.hypot(ring[2 * i]! - x, ring[2 * i + 1]! - y); if (d < bd) [b, bd] = [i, d]; } return b; };
    // Outward offset of ring vertex i (25 m), checked to be on dry land and off the lake.
    const off = (i: number): [number, number] => {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const tx = ring[2 * b]! - ring[2 * a]!, ty = ring[2 * b + 1]! - ring[2 * a + 1]!, tl = Math.hypot(tx, ty) || 1;
      let ox = -ty / tl, oy = tx / tl;
      const x = ring[2 * i]!, y = ring[2 * i + 1]!;
      if (L.inside(x + ox * 5, y + oy * 5)) [ox, oy] = [-ox, -oy];
      let d = 25;
      while (d < 120 && (L.dist(x + ox * d, y + oy * d, 30) < 25 || L.inside(x + ox * d, y + oy * d))) d += 5;
      return [x + ox * d, y + oy * d];
    };
    const result: Array<[number, number]> = [];
    let i = 0;
    while (i < pts.length) {
      if (!wet(pts[i]!)) { result.push(pts[i]!); i++; continue; }
      let j = i; while (j < pts.length && wet(pts[j]!)) j++;
      const a = result[result.length - 1] ?? pts[i]!, b = pts[Math.min(j, pts.length - 1)]!;
      const ia = nearest(a[0], a[1]), ib = nearest(b[0], b[1]);
      const fwd = (ib - ia + n) % n, back = (ia - ib + n) % n;
      const walk: number[] = [];
      if (fwd <= back) for (let s = 0; s <= fwd; s++) walk.push((ia + s) % n);
      else for (let s = 0; s <= back; s++) walk.push((ia - s + n) % n);
      for (const v of walk) result.push(off(v));
      i = j;
    }
    // Thin to every ~12 m.
    const thin: number[] = [];
    let last: [number, number] | null = null;
    result.forEach((p, q) => { if (!last || q === result.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 12) { thin.push(Math.round(p[0]), Math.round(p[1])); last = p; } });
    return thin;
  };
  nz.roads.forEach((line, ri) => {
    let changed = line;
    lakes.forEach((L, k) => {
      let hit = false;
      for (let i = 0; i + 2 < changed.length && !hit; i += 2) for (let s = 0; s <= 10; s++) { const x = changed[i]! + (changed[i + 2]! - changed[i]!) * s / 10, y = changed[i + 1]! + (changed[i + 3]! - changed[i + 1]!) * s / 10; if (L.inside(x, y)) { hit = true; break; } }
      if (hit) changed = detour(changed, k);
    });
    if (changed !== line) out.roads!.push({ place: 'nz', index: ri, line: changed, reason: 'Ran through a lake (Lake Tekapo or Lake Pukaki). Rerouted along the shore, about 25 m from the water.' });
  });

  // Test routes through lakes: same detour, in world coordinates.
  for (const t of w.testRoutes) {
    if (t.mode === 'boat') continue;
    const p = w.places.find((q) => q.id === (t.id === 'south' ? 'nz' : ''));
    if (!p) continue;
    let local = t.path.flatMap(([x, y]) => [x - p.x, y - p.y]);
    const before = local;
    lakes.forEach((L, k) => {
      let hit = false;
      for (let i = 0; i + 2 < local.length && !hit; i += 2) for (let s = 0; s <= 20; s++) { const x = local[i]! + (local[i + 2]! - local[i]!) * s / 20, y = local[i + 1]! + (local[i + 3]! - local[i + 1]!) * s / 20; if (L.inside(x, y)) { hit = true; break; } }
      if (hit) local = detour(local, k);
    });
    if (local !== before) {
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
}, 120000);
