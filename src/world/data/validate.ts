/**
 * Validation of docs/world/world.json against MAP-SPEC.md (version 2).
 * Errors stop the build; warnings are printed and listed in the report.
 * Pure: runs in the Vite plugin at build time and in the tests.
 *
 * Imports carry `.ts` extensions because vite.config.ts loads this file natively.
 */
import { inPolygon, ringBox, ringDist, segDist2, type Box } from '../geom.ts';
import type { RawPlace, RawWorld } from './format.ts';

export interface Finding {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

const EARTH_M_PER_DEG = 111195;
const DEG = Math.PI / 180;
/** MAP-SPEC: every gap between places is at least 690 m. */
export const MIN_GAP_M = 690;

/** Place-local position of a real point, with the MAP-SPEC formula (lon 0–360). */
export function formulaLocal(p: Pick<RawPlace, 'lat0' | 'lon0' | 'scale'>, lat: number, lon: number): [number, number] {
  return [((lon - p.lon0) * Math.cos(p.lat0 * DEG) * EARTH_M_PER_DEG) / p.scale, (-(lat - p.lat0) * EARTH_M_PER_DEG) / p.scale];
}

/** Is a place-local point on land: inside a land polygon and outside every lake? */
export function onLand(p: Pick<RawPlace, 'land' | 'lakes'>, x: number, y: number): boolean {
  if (!p.land.some((poly) => inPolygon(x, y, poly))) return false;
  return !p.lakes.some((poly) => inPolygon(x, y, poly));
}

/** Smallest coast-to-coast distance between two places (world metres), or Infinity when clearly far apart. */
export function placeGap(a: RawPlace, b: RawPlace, within = 3000): number {
  const box = (p: RawPlace): Box => {
    const bx = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const poly of p.land) if (poly[0]) ringBox(poly[0], bx);
    return { x0: bx.x0 + p.x, y0: bx.y0 + p.y, x1: bx.x1 + p.x, y1: bx.y1 + p.y };
  };
  const A = box(a), B = box(b);
  const dx = Math.max(0, A.x0 - B.x1, B.x0 - A.x1), dy = Math.max(0, A.y0 - B.y1, B.y0 - A.y1);
  if (Math.hypot(dx, dy) > within) return Infinity;
  let best = Infinity;
  const oneWay = (p: RawPlace, q: RawPlace): void => {
    const ox = p.x - q.x, oy = p.y - q.y; // p-local → q-local
    for (const pp of p.land) {
      const r = pp[0]!;
      for (let i = 0; i < r.length; i += 2) {
        const x = r[i]! + ox, y = r[i + 1]! + oy;
        for (const qq of q.land) {
          const s = qq[0]!;
          for (let k = 0, j = s.length - 2; k < s.length; j = k, k += 2) {
            const d = segDist2(x, y, s[j]!, s[j + 1]!, s[k]!, s[k + 1]!);
            if (d < best) best = d;
          }
        }
      }
    }
  };
  oneWay(a, b);
  oneWay(b, a);
  return Math.sqrt(best);
}

/** Is any land point of `a` inside `b`'s land (an overlap)? Sampled on vertices. */
function overlaps(a: RawPlace, b: RawPlace): boolean {
  for (const pp of a.land) {
    const r = pp[0]!;
    for (let i = 0; i < r.length; i += 2) if (b.land.some((q) => inPolygon(r[i]! + a.x - b.x, r[i + 1]! + a.y - b.y, q))) return true;
  }
  return false;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRing = (r: unknown): r is number[] => Array.isArray(r) && r.length >= 6 && r.length % 2 === 0 && r.every(finite);

export function validateWorld(w: RawWorld, exceptions: ReadonlyArray<{ place: string; rule: string }> = []): Finding[] {
  const out: Finding[] = [];
  const err = (where: string, message: string): void => void out.push({ level: 'error', where, message });
  const warn = (where: string, message: string): void => void out.push({ level: 'warning', where, message });

  if (w.meta?.version !== 2) err('meta', `meta.version is ${String(w.meta?.version)}; this engine reads version 2`);
  if (!Array.isArray(w.places) || !w.places.length) {
    err('places', 'no places');
    return out;
  }
  const speeds = w.meta.speedsMps ?? {};
  const ids = new Set<string>();

  for (const p of w.places) {
    const at = `place ${p.id}`;
    if (ids.has(p.id)) err(at, 'duplicate id');
    ids.add(p.id);
    for (const k of ['x', 'y', 'lat0', 'lon0', 'scale', 'size', 'realAreaKm2', 'realSizeKm', 'widen', 'speed'] as const) if (!finite(p[k])) err(at, `${k} is not a number`);
    if (!(p.lon0 >= 0 && p.lon0 < 360)) err(at, `lon0 ${p.lon0} is not in 0–360`);
    if (!(p.scale > 0)) err(at, 'scale must be positive');
    if (!(p.mode in { foot: 1, moped: 1, car: 1, snow: 1 })) err(at, `unknown mode ${String(p.mode)}`);
    if (p.mode !== 'car' && p.mode !== 'snow' && speeds[p.mode] !== undefined && speeds[p.mode] !== p.speed) warn(at, `speed ${p.speed} differs from meta.speedsMps.${p.mode} ${speeds[p.mode]}`);
    for (const [name, list] of [['land', p.land], ['lakes', p.lakes]] as const) {
      if (!Array.isArray(list)) {
        err(at, `${name} missing`);
        continue;
      }
      list.forEach((poly, i) => {
        if (!Array.isArray(poly) || !poly.length) err(at, `${name}[${i}] is empty`);
        else poly.forEach((r, k) => {
          if (!isRing(r)) err(at, `${name}[${i}][${k}] is not a flat ring of at least 3 points`);
          else if (r[0] === r[r.length - 2] && r[1] === r[r.length - 1]) warn(at, `${name}[${i}][${k}] is closed (rings should not repeat the first point)`);
        });
      });
    }
    if (p.kind === 'atoll') {
      if (!isRing(p.lagoon)) err(at, 'atoll without a lagoon ring');
      if (!finite(p.ringAreaKm2)) err(at, 'atoll without ringAreaKm2');
    } else if (p.lagoon !== undefined) warn(at, 'lagoon on a place that is not an atoll');
    p.roads.forEach((r, i) => {
      if (!Array.isArray(r) || r.length < 4 || r.length % 2 || !r.every(finite)) err(at, `roads[${i}] is not a flat polyline`);
    });
    for (const k of p.peaks) {
      if (![k.x, k.y, k.realM, k.gameM, k.radius].every(finite) || k.radius <= 0) err(at, 'peak with a bad field');
      else if (Math.abs(k.realM ** 0.62 - k.gameM) > 1.5) warn(at, `peak ${k.realM} m: gameM ${k.gameM} is not realM^0.62 (${(k.realM ** 0.62).toFixed(0)})`);
    }

    // Size rule: 200 × L^0.4, L = sqrt(area); atolls use the reef ring. Antarctica is cropped, so only a warning.
    const area = p.kind === 'atoll' ? p.ringAreaKm2 ?? p.realAreaKm2 : p.realAreaKm2;
    const size = 200 * Math.sqrt(area) ** 0.4;
    if (Math.abs(size - p.size) > 2 && !exceptions.some((e) => e.place === p.id && e.rule === 'size')) (p.kind === 'ice' ? warn : err)(at, `size ${p.size} m, but 200·L^0.4 gives ${size.toFixed(0)} m`);

    for (const s of p.stops) {
      const where = `${at}, stop "${s.name}"`;
      if (![s.lat, s.lon, s.x, s.y, s.r, s.movedM].every(finite)) {
        err(where, 'stop with a bad field');
        continue;
      }
      if (!(s.lon >= 0 && s.lon < 360)) err(where, `lon ${s.lon} is not in 0–360`);
      const [fx, fy] = formulaLocal(p, s.lat, s.lon);
      const moved = Math.hypot(fx - s.x, fy - s.y);
      if (Math.abs(moved - s.movedM) > 2) warn(where, `movedM ${s.movedM}, but the formula puts it ${moved.toFixed(0)} m away`);
      if (!onLand(p, s.x, s.y)) {
        const inLake = p.lakes.some((poly) => inPolygon(s.x, s.y, poly));
        warn(where, inLake ? 'centre is in a lake' : `centre is ${Math.min(...p.land.map((poly) => ringDist(s.x, s.y, poly[0]!))).toFixed(0)} m off the coast`);
      }
    }
  }

  // Crossings point at real places.
  for (const p of w.places) for (const c of p.crossings) if (!ids.has(c.to)) err(`place ${p.id}`, `crossing to unknown place ${c.to}`);

  // Overlaps and gaps.
  for (let i = 0; i < w.places.length; i++)
    for (let j = i + 1; j < w.places.length; j++) {
      const a = w.places[i]!, b = w.places[j]!;
      const gap = placeGap(a, b);
      if (!Number.isFinite(gap)) continue;
      if (overlaps(a, b) || overlaps(b, a)) err(`${a.id} – ${b.id}`, 'places overlap');
      else if (gap < MIN_GAP_M) err(`${a.id} – ${b.id}`, `gap ${gap.toFixed(0)} m is under ${MIN_GAP_M} m`);
    }

  // Size order matches real area, except atolls and Antarctica.
  const ranked = w.places.filter((p) => p.kind !== 'atoll' && p.kind !== 'ice').sort((a, b) => b.realAreaKm2 - a.realAreaKm2);
  for (let i = 1; i < ranked.length; i++) if (ranked[i]!.size > ranked[i - 1]!.size) err(`size order`, `${ranked[i]!.id} is larger than ${ranked[i - 1]!.id} but has less real area`);

  // Test routes: the stated length and time agree with the path.
  for (const t of w.testRoutes) {
    let len = 0;
    for (let i = 1; i < t.path.length; i++) len += Math.hypot(t.path[i]![0] - t.path[i - 1]![0], t.path[i]![1] - t.path[i - 1]![1]);
    if (Math.abs(len - t.metres) > Math.max(5, t.metres * 0.005)) warn(`test route ${t.id}`, `path is ${len.toFixed(0)} m, file says ${t.metres} m`);
    if (t.speed > 0 && Math.abs(len / t.speed - t.seconds) > 2) warn(`test route ${t.id}`, `${len.toFixed(0)} m at ${t.speed} m/s is ${(len / t.speed).toFixed(0)} s, file says ${t.seconds} s`);
  }
  return out;
}

/** Roads whose points leave the land or enter a lake (the engine bridges short gaps on main roads). */
export function roadsInWater(p: RawPlace): Array<{ road: number; metres: number }> {
  const out: Array<{ road: number; metres: number }> = [];
  p.roads.forEach((r, i) => {
    let wet = 0;
    for (let k = 2; k < r.length; k += 2) {
      const ax = r[k - 2]!, ay = r[k - 1]!, bx = r[k]!, by = r[k + 1]!;
      const d = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(d / 2));
      for (let s = 0; s < n; s++) {
        const t = (s + 0.5) / n;
        if (!onLand(p, ax + (bx - ax) * t, ay + (by - ay) * t)) wet += d / n;
      }
    }
    if (wet > 0.5) out.push({ road: i, metres: wet });
  });
  return out;
}
