/**
 * One-off: the flattest ground next to Lake Wakatipu for the Queenstown stop (map v2 terrain).
 *   npx vitest run tools/world/queenstown.test.ts → tools/world/out/queenstown.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { WorldCoords } from '../../src/world/coords';
import { loadWorld } from '../../src/world/data/loadWorld';
import { splitWorld } from '../../src/world/data/split';
import { PlaceTerrain } from '../../src/world/terrain/PlaceTerrain';

it('queenstown', () => {
  const { world, overrides } = loadWorld();
  const { index, files } = splitWorld(world, 't', overrides);
  const header = index.places.find((p) => p.id === 'nz')!;
  const t = new PlaceTerrain({ ...header, file: '' }, files.get('nz')!);
  const s = t.header.stops.find((q) => q.name === 'Queenstown')!;
  const lake = 1; // Lake Wakatipu
  // Steepest slope seen from the point out to 25 m, in 8 directions.
  const worst = (x: number, y: number) => {
    const h0 = t.height(x, y);
    let m = 0;
    for (let a = 0; a < 8; a++) for (const r of [8, 16, 25]) m = Math.max(m, Math.abs(t.height(x + Math.cos(a * Math.PI / 4) * r, y + Math.sin(a * Math.PI / 4) * r) - h0) / r);
    return m;
  };
  const L = (t as unknown as { lakes: Array<{ dist: (x: number, y: number, m: number) => number; inside: (x: number, y: number) => boolean }> }).lakes[lake]!;
  let best: { x: number; y: number; slope: number; toLake: number; moved: number; score: number } | null = null;
  for (let dy = -300; dy <= 300; dy += 5)
    for (let dx = -300; dx <= 300; dx += 5) {
      const x = s.x + dx, y = s.y + dy, moved = Math.hypot(dx, dy);
      if (moved > 300 || L.inside(x, y)) continue;
      const toLake = L.dist(x, y, 80);
      if (toLake < 25 || toLake > 60) continue;
      const smp = t.sample(x, y);
      if (smp.water || smp.h <= 0 || t.lakeAt(x, y) >= 0) continue;
      const slope = worst(x, y);
      const score = slope + moved * 0.0002;
      if (!best || score < best.score) best = { x, y, slope, toLake, moved, score };
    }
  const ll = new WorldCoords(index.places as never).maps.find((m) => m.place.id === 'nz')!.inverse(best!.x, best!.y);
  mkdirSync('tools/world/out', { recursive: true });
  writeFileSync('tools/world/out/queenstown.json', JSON.stringify({ from: { x: s.x, y: s.y, slope: worst(s.x, s.y), toLake: L.dist(s.x, s.y, 400) }, best, lat: ll.lat, lon: ll.lon }, null, 1));
}, 120000);
