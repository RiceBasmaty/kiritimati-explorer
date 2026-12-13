/**
 * Sydney building library: the generic, non-landmark city.
 *
 * Twelve archetypes cover what you see from the harbour and the streets: the
 * Victorian terraces of Paddington and the Rocks, Federation bungalows and
 * weatherboard cottages, sandstone warehouses, corner pubs, Art Deco and
 * 1960s brick flats, modern apartment blocks, the CBD's glass and precast
 * towers, Walsh Bay's finger wharves and sandstone Gothic churches.
 *
 * Style: real proportions and the features that make each type recognisable
 * (lace balconies, parapets, terracotta hips, awnings, setbacks), drawn as
 * chunky masses in the cosy palette. All colours derive from palette tokens.
 */
import type * as THREE from 'three';
import { shade } from '../style/palette';
import {
  awning,
  band,
  chimney,
  cornice,
  edge,
  edges,
  flatRoof,
  lotRing,
  type Mesher,
  type P2,
  pitchedRoof,
  railing,
  rooftopClutter,
  type WindowSpec,
  windowAt,
  windowRows,
  windowSlots,
} from './kit';
import { type Archetype, type BuildArgs, registerLibrary } from './library';

const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length) % xs.length]!;

/** Sydney materials, all derived from palette tokens. */
const C = {
  // Walls
  sandstone: shade('sand', 0.9, 'timber', 0.22),
  sandstoneDark: shade('sand', 0.74, 'timber', 0.3),
  sandstonePale: shade('sand', 0.98, 'whitewash', 0.3),
  redBrick: shade('roofRed', 0.66, 'timber', 0.4),
  brownBrick: shade('timber', 0.72, 'roofRed', 0.2),
  creamBrick: shade('sand', 0.95, 'timber', 0.12),
  stucco: shade('whitewash', 0.95, 'sand', 0.35),
  render: shade('whitewash', 0.96),
  concrete: shade('rock', 1.05, 'sand', 0.3),
  precast: shade('sand', 0.86, 'rock', 0.45),
  granite: shade('rock', 0.85, 'roofRed', 0.08),
  // Pastel terrace / cottage paints
  pastels: [
    shade('whitewash', 0.96, 'roofRed', 0.22),
    shade('whitewash', 0.96, 'shallowWater', 0.35),
    shade('whitewash', 0.98, 'sun', 0.6),
    shade('whitewash', 0.95, 'glass', 0.4),
    shade('sand', 1.0, 'roofRed', 0.1),
    shade('whitewash', 0.94, 'foliageLight', 0.3),
    shade('sand', 0.95, 'whitewash', 0.4),
  ],
  // Trims and accents
  white: shade('whitewash', 1.02),
  heritageGreen: shade('foliageDark', 0.62, 'ink', 0.25),
  maroon: shade('roofRed', 0.52, 'ink', 0.25),
  charcoal: shade('ink', 1.4, 'rock', 0.3),
  timber: shade('timber', 0.9),
  wharfGrey: shade('rock', 0.95, 'foliageDark', 0.15),
  accent: shade('roofRed', 1.0, 'sand', 0.15),
  // Roofs
  terracotta: shade('roofRed', 0.92, 'sand', 0.12),
  terracottaDark: shade('roofRed', 0.72, 'timber', 0.3),
  slate: shade('rock', 0.72, 'ink', 0.12),
  corrugated: shade('rock', 1.08, 'sand', 0.3),
  corrugatedRed: shade('roofRed', 0.78, 'rock', 0.3),
  corrugatedGreen: shade('foliageDark', 0.85, 'rock', 0.35),
  roofDeck: shade('rock', 0.88, 'whitewash', 0.2),
  // Glass
  glass: shade('ink', 1.5, 'glass', 0.45),
  glassLight: shade('glass', 0.95, 'whitewash', 0.15),
  glassBlue: shade('glass', 0.82, 'skyTop', 0.25),
  glassTeal: shade('glass', 0.78, 'shallowWater', 0.3),
  glassBronze: shade('timber', 0.62, 'glass', 0.3),
};

const win = (o: Partial<WindowSpec> & Pick<WindowSpec, 'w' | 'h'>): WindowSpec => ({ sill: 0.9, spacing: 2.4, glass: C.glass, frame: C.white, frameW: 0.12, ...o });

/** Facade edges of a lot: front (+z), right (+x), back (−z), left (−x). */
function lotEdges(w: number, d: number): { front: ReturnType<typeof edge>; right: ReturnType<typeof edge>; back: ReturnType<typeof edge>; left: ReturnType<typeof edge> } {
  const [front, right, back, left] = edges(lotRing(w, d)) as [ReturnType<typeof edge>, ReturnType<typeof edge>, ReturnType<typeof edge>, ReturnType<typeof edge>];
  return { front, right, back, left };
}

/** A plain block: walls with a vertical gradient. */
function block(m: Mesher, ring: readonly P2[], y0: number, y1: number, wall: THREE.Color, k = 0.12): void {
  m.gradient(y0, y1 - y0, k);
  m.walls(ring, y0, y1, wall);
  m.gradient(0, 1, 0);
}

// ---------------------------------------------------------------------------
// 1. Victorian terrace row (Paddington, Glebe, the Rocks)
// ---------------------------------------------------------------------------

const terrace: Archetype = {
  id: 'au.terrace-victorian',
  name: 'Victorian terrace',
  era: '1850s–1890s',
  description: 'Two-storey row houses with cast-iron lace balconies, party-wall fins and a parapet hiding the roof. Paddington, Glebe, Surry Hills, the Rocks.',
  storeys: [2, 3],
  front: 'short',
  samples: [
    { w: 25, d: 13, storeys: 2, seed: 3 },
    { w: 15, d: 12, storeys: 2, seed: 11 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.5;
    const top = storeys * H;
    const units = Math.max(1, Math.round(w / 5));
    const uw = w / units;
    const roofCol = pick(rng, [C.corrugated, C.slate, C.corrugatedRed]);
    for (let i = 0; i < units; i++) {
      const x0 = -w / 2 + i * uw;
      const cx = x0 + uw / 2;
      const paint = pick(rng, C.pastels);
      const trim = pick(rng, [C.heritageGreen, C.maroon, C.charcoal, C.white]);
      const ring: P2[] = [[x0, d / 2], [x0 + uw, d / 2], [x0 + uw, -d / 2], [x0, -d / 2]];
      block(m, ring, -0.4, top, paint, 0.1);
      const f = edge([x0, d / 2], [x0 + uw, d / 2]);
      // Ground floor: door (at the party-wall side) and a tall sash window.
      const doorS = i % 2 ? uw - 1.1 : 1.1;
      windowAt(m, f, doorS, 0.1, { w: 1.0, h: 2.3, sill: 0, spacing: 1, glass: trim, frame: C.white, frameW: 0.1 });
      windowAt(m, f, i % 2 ? 1.8 : uw - 1.8, 0.9, win({ w: 1.3, h: 2.0 }));
      // Upper floors: French doors onto the balcony.
      for (let s = 1; s < storeys; s++) {
        for (const sx of windowSlots(uw, { w: 1.0, spacing: 1.9, margin: 0.9 })) windowAt(m, f, sx, s * H + 0.15, win({ w: 0.95, h: 2.4, frame: trim }));
      }
      // Balcony: floor slab, lace railing, lace frieze under a bull-nosed veranda roof.
      const depth = 1.9;
      m.box(cx, H - 0.15, d / 2 + depth / 2, uw, 0.22, depth, C.white);
      railing(m, f, H + 0.07, 1.0, depth - 0.05, C.white);
      awning(m, f, { y: top - 0.6, depth, drop: 0.5, col: roofCol, under: paint, fascia: C.white });
      railing(m, f, top - 1.45, 0.35, depth - 0.05, C.white);
      // Ground-floor veranda posts and a tiled path.
      for (const px of [x0 + 0.2, x0 + uw - 0.2]) m.cylinder(px, 0, d / 2 + depth - 0.15, 0.07, top - 1.1, 4, C.white);
      // Parapet with a small pediment and cornice.
      const p0 = top, p1 = top + 1.1;
      m.quad([x0, p0, d / 2], [x0 + uw, p0, d / 2], [x0 + uw, p1, d / 2], [x0, p1, d / 2], paint);
      m.quad([x0 + uw, p1, d / 2 - 0.25], [x0, p1, d / 2 - 0.25], [x0, p0, d / 2 - 0.25], [x0 + uw, p0, d / 2 - 0.25], paint);
      m.tri([cx - 1.1, p1, d / 2], [cx + 1.1, p1, d / 2], [cx, p1 + 0.7, d / 2], paint);
      cornice(m, f, p1 - 0.05, 0.18, 0.2, C.white);
      // Party-wall fin between units, out to the balcony edge, with a chimney on top.
      if (i > 0) {
        m.box(x0, 0, d / 2 + depth / 2 - 0.1, 0.35, top + 0.4, depth + 0.2, paint, C.white);
        chimney(m, x0, top + 1.2, 0.5, 1.6, C.redBrick, C.sandstoneDark);
      }
      // Rear: two windows per storey, lean-to kitchen wing.
      const b = edge([x0 + uw, -d / 2], [x0, -d / 2]);
      windowRows(m, b, { y0: 0, storeyH: H, from: 0, to: storeys, spec: win({ w: 0.9, h: 1.5, spacing: 2.2, frame: trim }) });
      m.box(cx - uw * 0.15, 0, -d / 2 - 2, uw * 0.55, 2.8, 4, paint, roofCol);
    }
    // Main roof behind the parapets, ridge parallel to the street.
    pitchedRoof(m, w, d, { y: top, rise: 2.0, overhang: 0, col: roofCol, ridge: 'x', gable: C.stucco });
    // End fins at both ends of the row.
    for (const ex of [-w / 2, w / 2]) m.box(ex, 0, d / 2 + 0.85, 0.4, top + 0.5, 1.9, C.stucco, C.white);
    return top + 2.0;
  },
};

// ---------------------------------------------------------------------------
// 2. Federation bungalow (Haberfield, Mosman, the North Shore)
// ---------------------------------------------------------------------------

const federation: Archetype = {
  id: 'au.federation-bungalow',
  name: 'Federation bungalow',
  era: '1890s–1915',
  description: 'Red-brick house under a terracotta hip roof, with a projecting front gable bay, a white-trimmed veranda and tall chimneys. Haberfield, Mosman, Ashfield.',
  storeys: [1, 1],
  front: 'long',
  samples: [
    { w: 13, d: 15, storeys: 1, seed: 5 },
    { w: 12, d: 14, storeys: 1, seed: 8 },
  ],
  build(m, { w, d, rng }) {
    const H = 3.3;
    const brick = pick(rng, [C.redBrick, C.redBrick, C.brownBrick]);
    const roof = pick(rng, [C.terracotta, C.terracotta, C.terracottaDark]);
    const left = rng() < 0.5;
    const bayW = Math.min(5.2, w * 0.42), bayD = 2.2;
    const bayX = left ? -w / 2 + bayW / 2 : w / 2 - bayW / 2;
    // Main body (set back so the bay projects).
    const ring = lotRing(w, d - bayD);
    const shift = -bayD / 2;
    const r2 = ring.map(([x, z]) => [x, z + shift] as P2);
    block(m, r2, -0.5, H, brick, 0.08);
    // Base band of darker brick and a rendered sill course.
    for (const e of edges(r2)) band(m, e, -0.5, 0.9, C.terracottaDark, 0.03);
    pitchedRoof(m, w, d - bayD, { y: H, rise: 3.4, overhang: 0.6, col: roof, hip: true, cz: shift });
    // Bay with its own gable facing the street, half-timbered.
    const bay: P2[] = [[bayX - bayW / 2, d / 2], [bayX + bayW / 2, d / 2], [bayX + bayW / 2, d / 2 - bayD - 1], [bayX - bayW / 2, d / 2 - bayD - 1]];
    block(m, bay, -0.5, H, brick, 0.08);
    pitchedRoof(m, bayW, bayD + 2.5, { y: H, rise: 3.0, overhang: 0.5, col: roof, ridge: 'z', cx: bayX, cz: d / 2 - (bayD + 2.5) / 2 + 0.3, gable: C.stucco });
    const bf = edge([bayX - bayW / 2, d / 2], [bayX + bayW / 2, d / 2]);
    // Bay window: three casements under a little hood.
    for (const s of [bayW / 2 - 1.2, bayW / 2, bayW / 2 + 1.2]) windowAt(m, bf, s, 0.9, win({ w: 1.0, h: 1.7, frame: C.white }));
    awning(m, bf, { y: 2.95, depth: 0.6, drop: 0.25, from: 0.4, to: bayW - 0.4, col: roof });
    // Half-timbering in the gable.
    for (let k = -1; k <= 1; k++) m.box(bayX + k * 1.1, H + 0.1, d / 2 + 0.05, 0.16, 1.8 - Math.abs(k) * 0.9, 0.1, C.white);
    // Veranda across the rest of the front.
    const front = edge([-w / 2, d / 2 - bayD], [w / 2, d / 2 - bayD]);
    const vFrom = left ? bayW : 0, vTo = left ? w : w - bayW;
    awning(m, front, { y: 3.0, depth: 2.4, drop: 0.45, from: vFrom, to: vTo, col: roof, under: C.white, posts: { col: C.white, spacing: 2.6, r: 0.09 }, fascia: C.white });
    railing(m, front, 2.35, 0.3, 2.3, C.white, vFrom, vTo);
    m.box((left ? (vFrom + vTo) / 2 : (vFrom + vTo) / 2) - w / 2, 0, d / 2 - bayD + 1.2, vTo - vFrom, 0.35, 2.4, C.terracottaDark, C.sandstonePale);
    windowAt(m, front, left ? vFrom + 1.6 : vTo - 1.6, 0.05, { w: 1.0, h: 2.3, sill: 0, spacing: 1, glass: C.maroon, frame: C.white, frameW: 0.1 });
    windowAt(m, front, left ? vTo - 1.8 : vFrom + 1.8, 0.9, win({ w: 1.2, h: 1.8 }));
    // Side and rear windows.
    const e = lotEdges(w, d - bayD);
    for (const side of [e.right, e.left, e.back]) {
      const sh = edge([side.a[0], side.a[1] + shift], [side.b[0], side.b[1] + shift]);
      windowRows(m, sh, { y0: 0, storeyH: H, from: 0, to: 1, spec: win({ w: 1.0, h: 1.6, spacing: 3.2, margin: 1.4 }) });
    }
    // Chimneys.
    chimney(m, w * 0.25, H + 1.2, shift - 1, 2.6, brick, C.sandstonePale);
    chimney(m, -w * 0.2, H + 1.0, shift + 1.5, 2.4, brick, C.sandstonePale);
    return H + 3.6;
  },
};

// ---------------------------------------------------------------------------
// 3. Weatherboard cottage (Balmain, Birchgrove)
// ---------------------------------------------------------------------------

const cottage: Archetype = {
  id: 'au.weatherboard-cottage',
  name: 'Weatherboard cottage',
  era: '1860s–1920s',
  description: 'Small single-storey timber cottage with a corrugated-iron roof and a full-width front veranda, painted in soft colours. Balmain, Birchgrove, Annandale.',
  storeys: [1, 1],
  front: 'short',
  samples: [
    { w: 7, d: 11, storeys: 1, seed: 2 },
    { w: 8, d: 12, storeys: 1, seed: 21 },
  ],
  build(m, { w, d, rng }) {
    const H = 3.1;
    const paint = pick(rng, C.pastels);
    const trim = pick(rng, [C.white, C.heritageGreen, C.maroon]);
    const roof = pick(rng, [C.corrugated, C.corrugatedRed, C.corrugatedGreen]);
    const ring = lotRing(w, d - 2);
    const r2 = ring.map(([x, z]) => [x, z - 1] as P2);
    block(m, r2, -0.6, H, paint, 0.06);
    // Weatherboard lines: a few faint bands.
    for (const e of edges(r2)) for (let y = 0.3; y < H; y += 0.6) band(m, e, y, 0.05, paint.clone().multiplyScalar(0.9), 0.02);
    pitchedRoof(m, w, d - 2, { y: H, rise: 2.4, overhang: 0.35, col: roof, ridge: 'x', cz: -1, gable: paint });
    const f = edge([-w / 2, d / 2 - 2], [w / 2, d / 2 - 2]);
    windowAt(m, f, w / 2, 0.05, { w: 0.95, h: 2.2, sill: 0, spacing: 1, glass: trim, frame: C.white, frameW: 0.1 });
    for (const s of [w / 2 - 2.0, w / 2 + 2.0]) windowAt(m, f, s, 0.9, win({ w: 1.0, h: 1.7, ...(trim === C.white ? {} : { shutters: trim }) }));
    awning(m, f, { y: 2.8, depth: 1.9, drop: 0.5, col: roof, under: C.white, posts: { col: C.white, spacing: 2.4 }, fascia: C.white });
    railing(m, f, 0.4, 0.75, 1.85, C.white);
    m.box(0, 0, d / 2 - 1.05, w, 0.4, 1.9, C.timber, C.timber);
    chimney(m, w / 2 - 1.2, H + 0.6, -2, 2.0, C.redBrick, C.sandstoneDark);
    const e = lotEdges(w, d - 2);
    for (const side of [e.right, e.left]) windowRows(m, edge([side.a[0], side.a[1] - 1], [side.b[0], side.b[1] - 1]), { y0: 0, storeyH: H, from: 0, to: 1, spec: win({ w: 0.9, h: 1.5, spacing: 3.5, margin: 1.5 }) });
    // Little picket fence.
    railing(m, edge([-w / 2, d / 2 + 1.5], [w / 2, d / 2 + 1.5]), 0, 0.9, 0, C.white, 0, w / 2 - 0.6);
    railing(m, edge([-w / 2, d / 2 + 1.5], [w / 2, d / 2 + 1.5]), 0, 0.9, 0, C.white, w / 2 + 0.6, w);
    return H + 2.4;
  },
};

// ---------------------------------------------------------------------------
// 4. Sandstone warehouse / bond store (the Rocks, Millers Point)
// ---------------------------------------------------------------------------

const warehouse: Archetype = {
  id: 'au.sandstone-warehouse',
  name: 'Sandstone warehouse',
  era: '1830s–1880s',
  description: 'Three to five storeys of honey-coloured sandstone with small-paned windows, arched ground-floor openings, string courses and a slate roof. The Rocks, Millers Point.',
  storeys: [3, 5],
  front: 'long',
  samples: [
    { w: 22, d: 16, storeys: 4, seed: 4 },
    { w: 16, d: 14, storeys: 3, seed: 9 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.7;
    const top = storeys * H;
    const stone = pick(rng, [C.sandstone, C.sandstone, C.sandstonePale]);
    const ring = lotRing(w, d);
    block(m, ring, -0.6, top, stone, 0.14);
    const doors = pick(rng, [C.heritageGreen, C.maroon, C.charcoal]);
    for (const e of edges(ring)) {
      band(m, e, -0.6, 1.2, C.sandstoneDark, 0.05);
      for (let s = 1; s < storeys; s++) band(m, e, s * H - 0.1, 0.22, C.sandstoneDark, 0.06);
      // Ground floor: arched openings; upper floors: small sash windows.
      windowRows(m, e, { y0: 0, storeyH: H, from: 0, to: 1, spec: { w: 1.8, h: 2.4, sill: 0.3, spacing: 3.6, margin: 1.2, glass: doors, frame: C.sandstoneDark, frameW: 0.25, head: 'arch' } });
      windowRows(m, e, { y0: 0, storeyH: H, from: 1, to: storeys, spec: { w: 1.1, h: 1.7, sill: 0.9, spacing: 3.6, margin: 1.2, glass: C.glass, frame: C.white, frameW: 0.12 } });
      cornice(m, e, top - 0.4, 0.35, 0.35, C.sandstoneDark, stone);
    }
    // Loading-door column with a hoist beam on the front.
    const f = lotEdges(w, d).front;
    for (let s = 1; s < storeys; s++) windowAt(m, f, w / 2, s * H + 0.3, { w: 1.6, h: 2.5, sill: 0, spacing: 1, glass: C.timber, frame: C.sandstoneDark, frameW: 0.15 });
    m.box(0, top - 0.7, d / 2 + 0.6, 0.3, 0.3, 1.2, C.timber);
    pitchedRoof(m, w, d, { y: top, rise: Math.min(4.5, d * 0.28), overhang: 0.2, col: C.slate, ridge: 'x', gable: stone, hip: rng() < 0.4 });
    return top + 4;
  },
};

// ---------------------------------------------------------------------------
// 5. Corner pub (Victorian / Federation hotel)
// ---------------------------------------------------------------------------

const pub: Archetype = {
  id: 'au.corner-pub',
  name: 'Corner pub',
  era: '1880s–1930s',
  description: 'Two or three storeys on a street corner: glazed tiles on the ground floor, a wrap-around awning, a lace balcony upstairs and a named parapet. Every Sydney neighbourhood has one.',
  storeys: [2, 3],
  front: 'long',
  samples: [
    { w: 16, d: 14, storeys: 2, seed: 7 },
    { w: 14, d: 13, storeys: 3, seed: 13 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.8;
    const top = storeys * H;
    const wall = pick(rng, [C.stucco, C.creamBrick, shade('sand', 0.95, 'roofRed', 0.15)]);
    const tile = pick(rng, [C.heritageGreen, C.maroon, shade('glass', 0.55, 'ink', 0.3)]);
    // Chamfered corner at the front-right (the street corner).
    const k = 2.2;
    const ring: P2[] = [[-w / 2, d / 2], [w / 2 - k, d / 2], [w / 2, d / 2 - k], [w / 2, -d / 2], [-w / 2, -d / 2]];
    block(m, ring, -0.4, top, wall, 0.1);
    const es = edges(ring);
    const [front, corner, right] = es as [ReturnType<typeof edge>, ReturnType<typeof edge>, ReturnType<typeof edge>];
    for (const e of [front, corner, right]) {
      band(m, e, -0.4, 1.6, tile, 0.06);
      windowRows(m, e, { y0: 0, storeyH: H, from: 0, to: 1, spec: { w: 1.8, h: 2.2, sill: 0.4, spacing: 3.0, margin: 0.8, glass: C.glass, frame: tile, frameW: 0.15 } });
      windowRows(m, e, { y0: 0, storeyH: H, from: 1, to: storeys, spec: win({ w: 1.0, h: 2.2, sill: 0.5, spacing: 2.6, head: 'arch', frame: C.white }) });
      // Parapet with a name panel and cornice.
      band(m, e, top + 0.2, 0.7, shade('ink', 1.6, 'sand', 0.3), 0.08, e.len * 0.2, e.len * 0.8);
      cornice(m, e, top - 0.3, 0.3, 0.35, C.white);
    }
    flatRoof(m, ring, top, 1.3, wall, C.roofDeck, C.white);
    // Wrap-around street awning at the first-floor line with posts at the kerb.
    for (const e of [front, corner, right]) awning(m, e, { y: H - 0.2, depth: 3.0, drop: 0.25, col: C.corrugated, under: C.white, fascia: tile, ...(e === corner ? {} : { posts: { col: C.white, spacing: 3.5, r: 0.09 } }) });
    // Upstairs balcony with lace on the front.
    if (storeys >= 2) {
      railing(m, front, H + 0.05, 1.0, 2.9, C.white);
      railing(m, right, H + 0.05, 1.0, 2.9, C.white);
      awning(m, front, { y: 2 * H - 0.3, depth: 2.9, drop: 0.4, col: C.corrugated, under: wall, fascia: C.white });
      railing(m, front, 2 * H - 1.1, 0.35, 2.85, C.white);
    }
    // Corner door.
    windowAt(m, corner, corner.len / 2, 0.05, { w: 1.5, h: 2.6, sill: 0, spacing: 1, glass: C.timber, frame: tile, frameW: 0.2 });
    return top + 1.5;
  },
};

// ---------------------------------------------------------------------------
// 6. Art Deco flats (Elizabeth Bay, Potts Point, Kirribilli)
// ---------------------------------------------------------------------------

const artDeco: Archetype = {
  id: 'au.art-deco-flats',
  name: 'Art Deco flats',
  era: '1925–1940',
  description: 'Four- to six-storey walk-up in cream or apricot brick, with horizontal speed lines, a stepped stair tower and corner windows. Elizabeth Bay, Potts Point, Kirribilli.',
  storeys: [4, 6],
  front: 'long',
  samples: [
    { w: 20, d: 16, storeys: 5, seed: 6 },
    { w: 16, d: 14, storeys: 4, seed: 15 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.0;
    const top = storeys * H + 0.4;
    const brick = pick(rng, [C.creamBrick, shade('sand', 0.95, 'roofRed', 0.25), C.stucco]);
    const line = pick(rng, [C.brownBrick, C.heritageGreen, C.terracottaDark]);
    const ring = lotRing(w, d);
    block(m, ring, -0.4, top, brick, 0.12);
    for (const e of edges(ring)) {
      band(m, e, -0.4, 1.0, line, 0.04);
      windowRows(m, e, { y0: 0.4, storeyH: H, from: 0, to: storeys, spec: { w: 1.6, h: 1.5, sill: 0.9, spacing: 3.0, margin: 1.4, glass: C.glass, frame: C.white, frameW: 0.1 } });
      // Speed lines at the window heads.
      for (let s = 0; s < storeys; s++) band(m, e, 0.4 + s * H + 2.5, 0.12, line, 0.05);
    }
    flatRoof(m, ring, top, 0.9, brick, C.roofDeck, line);
    // Stepped stair tower in the middle of the front.
    const tw = 3.2;
    m.box(0, -0.4, d / 2 + 0.4, tw, top + 2.6, 0.9, brick, line);
    m.box(0, top + 2.2, d / 2 + 0.4, tw * 0.6, 1.2, 0.9, brick, line);
    const tf = edge([-tw / 2, d / 2 + 0.85], [tw / 2, d / 2 + 0.85]);
    for (let y = 2; y < top; y += 1.0) windowAt(m, tf, tw / 2, y, { w: 0.8, h: 0.6, sill: 0, spacing: 1, glass: C.glassLight, frame: line, frameW: 0.08 });
    windowAt(m, tf, tw / 2, 0, { w: 1.6, h: 2.4, sill: 0, spacing: 1, glass: C.timber, frame: line, frameW: 0.2 });
    return top + 3.8;
  },
};

// ---------------------------------------------------------------------------
// 7. Brick walk-up flats, 1960s ("six-pack")
// ---------------------------------------------------------------------------

const walkup: Archetype = {
  id: 'au.brick-walkup',
  name: 'Brick walk-up flats',
  era: '1955–1975',
  description: 'Three-storey blond or liver-brown brick flats with cantilevered concrete balconies and aluminium windows, under a low tiled hip roof. Found across the suburbs.',
  storeys: [3, 4],
  front: 'long',
  samples: [
    { w: 18, d: 13, storeys: 3, seed: 10 },
    { w: 22, d: 14, storeys: 4, seed: 19 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 2.9;
    const top = storeys * H + 0.5;
    const brick = pick(rng, [C.brownBrick, C.creamBrick, shade('sand', 0.82, 'timber', 0.35)]);
    const ring = lotRing(w, d);
    block(m, ring, -0.4, top, brick, 0.1);
    const e = lotEdges(w, d);
    for (const side of [e.right, e.left, e.back]) windowRows(m, side, { y0: 0.5, storeyH: H, from: 0, to: storeys, spec: { w: 1.5, h: 1.3, sill: 1.0, spacing: 3.4, margin: 1.4, glass: C.glassLight, frame: C.concrete, frameW: 0.08 } });
    // Front: balconies on alternating bays, sliding doors behind them.
    const bays = Math.max(2, Math.round(w / 6));
    const bw = w / bays;
    for (let b = 0; b < bays; b++) {
      const s = (b + 0.5) * bw;
      for (let st = 0; st < storeys; st++) {
        const y = 0.5 + st * H;
        windowAt(m, e.front, s, y + 0.05, { w: 2.2, h: 2.1, sill: 0, spacing: 1, glass: C.glass, frame: C.concrete, frameW: 0.08 });
        if (b % 2 === 0) {
          m.box(-w / 2 + s, y - 0.15, d / 2 + 0.8, bw * 0.9, 0.18, 1.6, C.concrete);
          railing(m, edge([-w / 2 + s - bw * 0.45, d / 2 + 1.6], [-w / 2 + s + bw * 0.45, d / 2 + 1.6]), y + 0.03, 1.0, 0, rng() < 0.5 ? C.white : C.concrete);
        } else {
          windowAt(m, e.front, s - 1.8, y + 1.0, { w: 0.6, h: 1.0, sill: 0, spacing: 1, glass: C.glassLight, frame: C.concrete, frameW: 0.06 });
        }
      }
    }
    pitchedRoof(m, w, d, { y: top, rise: 1.8, overhang: 0.6, col: pick(rng, [C.terracottaDark, C.terracotta, C.slate]), hip: true });
    return top + 1.8;
  },
};

// ---------------------------------------------------------------------------
// 8. Modern apartment block (Pyrmont, Barangaroo, Rhodes)
// ---------------------------------------------------------------------------

const apartments: Archetype = {
  id: 'au.modern-apartments',
  name: 'Modern apartments',
  era: '1995–today',
  description: 'Eight to twenty storeys of white render and glass, with deep balconies on every floor, coloured feature panels and set-back top floors. Pyrmont, Zetland, Barangaroo.',
  storeys: [8, 20],
  front: 'long',
  samples: [
    { w: 28, d: 18, storeys: 10, seed: 12 },
    { w: 22, d: 18, storeys: 14, seed: 23 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.1;
    const main = storeys - 2;
    const top = main * H + 0.6;
    const wall = pick(rng, [C.render, C.stucco, shade('whitewash', 0.92, 'rock', 0.25)]);
    const feature = pick(rng, [C.accent, C.timber, shade('foliageLight', 0.8, 'sand', 0.3), shade('sun', 0.85, 'roofRed', 0.25)]);
    const ring = lotRing(w, d);
    block(m, ring, -0.4, top, wall, 0.14);
    const e = lotEdges(w, d);
    // Glass ground floor (lobby, shops).
    for (const side of Object.values(e)) band(m, side, 0, 3.2, C.glassBlue, 0.05, 0.6, side.len - 0.6);
    // Floor-to-ceiling glass bands and balcony slabs on the front and sides.
    for (let st = 1; st < main; st++) {
      const y = 0.6 + st * H;
      for (const side of [e.front, e.back]) band(m, side, y + 0.25, 2.3, C.glassBlue, 0.04, 1.2, side.len - 1.2);
      for (const side of [e.right, e.left]) windowRows(m, side, { y0: y, storeyH: H, from: 0, to: 1, spec: { w: 1.8, h: 1.6, sill: 0.6, spacing: 3.6, margin: 1.5, glass: C.glassBlue, frame: wall, frameW: 0.05 } });
      m.box(0, y - 0.2, d / 2 + 0.9, w - 2, 0.25, 1.8, C.white);
      railing(m, edge([-w / 2 + 1, d / 2 + 1.75], [w / 2 - 1, d / 2 + 1.75]), y + 0.05, 1.0, 0, C.glassLight);
      m.box(0, y - 0.2, -d / 2 - 0.7, w - 6, 0.25, 1.4, C.white);
    }
    // Feature panels: vertical strip of colour on the front.
    const fx = (rng() - 0.5) * w * 0.4;
    m.box(fx, 3.2, d / 2 + 0.25, 3.2, top - 3.2, 0.5, feature, feature);
    // Set-back penthouse floors with a light roof blade.
    const pw = w - 5, pd = d - 5;
    const pr = lotRing(pw, pd);
    block(m, pr, top, top + 2 * H, wall, 0.06);
    for (const side of edges(pr)) band(m, side, top + 0.4, 2 * H - 0.8, C.glassBlue, 0.04, 0.8, side.len - 0.8);
    railing(m, e.front, top, 1.0, -0.05, C.glassLight);
    m.box(0, top + 2 * H, -0.5, w - 2, 0.35, d - 3, C.white);
    rooftopClutter(m, pw, pd, top + 2 * H + 0.35, rng, C.concrete, C.charcoal);
    return top + 2 * H + 1;
  },
};

// ---------------------------------------------------------------------------
// 9. CBD glass tower (Sydney CBD, North Sydney, Barangaroo)
// ---------------------------------------------------------------------------

const glassTower: Archetype = {
  id: 'au.cbd-glass-tower',
  name: 'CBD glass tower',
  era: '1990–today',
  description: 'Office tower on a stone podium: a set-back curtain-wall shaft with vertical fins and a crown hiding the plant. Sydney CBD, North Sydney, Barangaroo.',
  storeys: [25, 60],
  front: 'long',
  samples: [
    { w: 40, d: 34, storeys: 42, seed: 14 },
    { w: 34, d: 30, storeys: 30, seed: 22 },
  ],
  build(m, { w, d, storeys, rng }) {
    const PH = 4.4, H = 3.8;
    const podium = 4;
    const glass = pick(rng, [C.glassBlue, C.glassTeal, shade('glass', 0.7, 'rock', 0.35)]);
    const stone = pick(rng, [C.granite, C.sandstone, C.precast]);
    // Podium.
    const pr = lotRing(w, d);
    block(m, pr, -0.5, podium * PH, stone, 0.08);
    for (const e of edges(pr)) {
      band(m, e, 0, 5.5, C.glass, 0.05, 1.5, e.len - 1.5);
      windowRows(m, e, { y0: 0, storeyH: PH, from: 2, to: podium, spec: { w: 2.0, h: 2.6, sill: 0.8, spacing: 3.2, margin: 1.5, glass, frame: stone, frameW: 0.1 } });
    }
    flatRoof(m, pr, podium * PH, 1.0, stone, shade('foliageLight', 0.85), stone);
    // Shaft: chamfered corners on some towers.
    const sw = w - 6, sd = d - 6, ch = rng() < 0.5 ? 3 : 0;
    const sh: P2[] = ch
      ? [[-sw / 2 + ch, sd / 2], [sw / 2 - ch, sd / 2], [sw / 2, sd / 2 - ch], [sw / 2, -sd / 2 + ch], [sw / 2 - ch, -sd / 2], [-sw / 2 + ch, -sd / 2], [-sw / 2, -sd / 2 + ch], [-sw / 2, sd / 2 - ch]]
      : lotRing(sw, sd);
    const y0 = podium * PH, y1 = y0 + (storeys - podium) * H;
    m.gradient(y0, y1 - y0, 0.3);
    m.walls(sh, y0, y1, glass);
    // Vertical fins (every ~4.5 m) and a floor line every third storey: low frequency, no moiré.
    const fin = glass.clone().lerp(C.white, 0.45);
    for (const e of edges(sh)) {
      const n = Math.max(1, Math.round(e.len / 4.5));
      for (let i = 1; i < n; i++) {
        const s = (e.len * i) / n;
        const a = [e.a[0] + e.u[0] * s + e.n[0] * 0.2, e.a[1] + e.u[1] * s + e.n[1] * 0.2] as P2;
        m.quad2([a[0] - e.u[0] * 0.15, y0, a[1] - e.u[1] * 0.15], [a[0] + e.u[0] * 0.15, y0, a[1] + e.u[1] * 0.15], [a[0] + e.u[0] * 0.15, y1, a[1] + e.u[1] * 0.15], [a[0] - e.u[0] * 0.15, y1, a[1] - e.u[1] * 0.15], fin);
      }
      for (let st = 3; st < storeys - podium; st += 3) band(m, e, y0 + st * H, 0.35, fin, 0.08);
    }
    m.gradient(0, 1, 0);
    // Crown: an open frame above the roof with the plant inside, and a mast on tall ones.
    const crownH = 8;
    m.walls(sh, y1, y1 + crownH, fin);
    m.innerWalls(sh, y1, y1 + crownH, glass.clone().multiplyScalar(0.8));
    m.cap(sh, y1 + 0.05, C.roofDeck);
    rooftopClutter(m, sw * 0.7, sd * 0.7, y1, rng, C.concrete, C.charcoal);
    if (storeys > 38) m.cylinder(0, y1, 0, 0.6, 22, 6, C.white, C.white, 0.15);
    return y1 + crownH;
  },
};

// ---------------------------------------------------------------------------
// 10. CBD precast tower, 1970s–80s
// ---------------------------------------------------------------------------

const precastTower: Archetype = {
  id: 'au.cbd-precast-tower',
  name: 'Precast office tower',
  era: '1965–1990',
  description: 'Beige or grey precast concrete tower with deep horizontal window bands, piers at the corners and a plant room on top, raised over an open plaza. Sydney CBD, North Sydney, Parramatta.',
  storeys: [15, 40],
  front: 'long',
  samples: [
    { w: 32, d: 28, storeys: 26, seed: 16 },
    { w: 28, d: 26, storeys: 18, seed: 24 },
  ],
  build(m, { w, d, storeys, rng }) {
    const H = 3.6;
    const top = storeys * H;
    const conc = pick(rng, [C.precast, C.concrete, shade('sand', 0.8, 'timber', 0.25)]);
    const glass = pick(rng, [C.glassBronze, C.glass, shade('ink', 1.8, 'timber', 0.4)]);
    const ring = lotRing(w, d);
    // Recessed ground-floor lobby behind columns.
    const inner = lotRing(w - 4, d - 4);
    block(m, inner, -0.4, 6, C.glass, 0.05);
    for (const [x, z] of ring) m.box(x - Math.sign(x) * 0.8, -0.4, z - Math.sign(z) * 0.8, 1.6, 6.4, 1.6, conc);
    m.gradient(6, top - 6, 0.16);
    m.walls(ring, 6, top, conc);
    m.gradient(0, 1, 0);
    m.quad([-w / 2, 6, -d / 2], [w / 2, 6, -d / 2], [w / 2, 6, d / 2], [-w / 2, 6, d / 2], conc.clone().multiplyScalar(0.7));
    for (const e of edges(ring)) {
      // Window band in every storey; the spandrels between them are the wall.
      for (let st = 2; st < storeys; st++) band(m, e, st * H + 0.95, 1.7, glass, 0.05, 1.2, e.len - 1.2);
      // Corner piers.
      cornice(m, e, top - 0.2, 0.4, 0.3, conc.clone().multiplyScalar(0.9));
    }
    // Plant room.
    const pw = w * 0.55, pd = d * 0.55;
    block(m, lotRing(pw, pd), top, top + 6, conc.clone().multiplyScalar(0.88), 0.05);
    m.cap(lotRing(pw, pd), top + 6, C.roofDeck);
    m.cap(ring, top + 0.02, C.roofDeck);
    return top + 6;
  },
};

// ---------------------------------------------------------------------------
// 11. Finger wharf shed (Walsh Bay, Woolloomooloo)
// ---------------------------------------------------------------------------

const wharf: Archetype = {
  id: 'au.finger-wharf',
  name: 'Finger wharf shed',
  era: '1900–1925',
  description: 'Long two-storey timber cargo shed on a wharf, under a corrugated-iron gable, with big loading doors and cantilevered awnings along the sides. Walsh Bay, Woolloomooloo.',
  storeys: [2, 2],
  front: 'short',
  samples: [
    { w: 22, d: 70, storeys: 2, seed: 17 },
  ],
  build(m, { w, d, rng }) {
    const H = 4.6;
    const top = 2 * H;
    const paint = pick(rng, [C.wharfGrey, shade('sand', 0.9, 'rock', 0.4), shade('whitewash', 0.88, 'foliageLight', 0.2)]);
    const ring = lotRing(w, d);
    // Deck, slightly wider than the shed.
    m.box(0, -0.6, 0, w + 6, 0.6, d + 4, C.timber, shade('timber', 0.85, 'rock', 0.3));
    block(m, ring, 0, top, paint, 0.08);
    const e = lotEdges(w, d);
    for (const side of [e.right, e.left]) {
      // Loading doors along the ground floor, windows above, awning between.
      windowRows(m, side, { y0: 0, storeyH: H, from: 0, to: 1, spec: { w: 3.2, h: 3.4, sill: 0, spacing: 7, margin: 3, glass: C.timber, frame: C.white, frameW: 0.15 } });
      windowRows(m, side, { y0: 0, storeyH: H, from: 1, to: 2, spec: win({ w: 1.4, h: 1.6, sill: 1.2, spacing: 3.5, margin: 2 }) });
      awning(m, side, { y: H + 0.3, depth: 3.2, drop: 0.5, col: C.corrugated, under: paint });
    }
    for (const side of [e.front, e.back]) {
      windowAt(m, side, w / 2, 0, { w: 5, h: 4, sill: 0, spacing: 1, glass: C.timber, frame: C.white, frameW: 0.2 });
      windowRows(m, side, { y0: 0, storeyH: H, from: 1, to: 2, spec: win({ w: 1.4, h: 1.8, sill: 1.0, spacing: 3.2, margin: 2.5 }) });
    }
    pitchedRoof(m, w, d, { y: top, rise: 4, overhang: 0.6, col: C.corrugated, ridge: 'z', gable: paint });
    // Ridge ventilator (clerestory) along the top.
    m.box(0, top + 3.6, 0, 2.4, 1.2, d * 0.8, paint, C.corrugated);
    return top + 5;
  },
};

// ---------------------------------------------------------------------------
// 12. Sandstone Gothic church
// ---------------------------------------------------------------------------

const church: Archetype = {
  id: 'au.sandstone-church',
  name: 'Sandstone church',
  era: '1840s–1900',
  description: 'Gothic Revival church in Sydney sandstone: a steep slate roof, buttresses, lancet windows and a tower with a spire on the street front. Found in every older suburb.',
  storeys: [1, 1],
  front: 'short',
  samples: [
    { w: 14, d: 32, storeys: 1, seed: 18 },
  ],
  build(m, { w, d, rng }) {
    const H = 9;
    const stone = pick(rng, [C.sandstone, C.sandstonePale]);
    const ring = lotRing(w, d - 6);
    const r2 = ring.map(([x, z]) => [x, z - 3] as P2);
    block(m, r2, -0.5, H, stone, 0.12);
    pitchedRoof(m, w, d - 6, { y: H, rise: 8, overhang: 0.4, col: C.slate, ridge: 'z', cz: -3, gable: stone });
    const e = edges(r2);
    for (const side of [e[1]!, e[3]!]) {
      windowRows(m, side, { y0: 0, storeyH: H, from: 0, to: 1, spec: { w: 1.4, h: 4.2, sill: 2.2, spacing: 4, margin: 2.5, glass: C.glassBlue, frame: C.sandstoneDark, frameW: 0.2, head: 'pointed' } });
      // Buttresses between the windows.
      const slots = windowSlots(side.len, { w: 1.4, spacing: 4, margin: 2.5 });
      for (let i = 0; i <= slots.length; i++) {
        const s = i === 0 ? 0.5 : i === slots.length ? side.len - 0.5 : (slots[i - 1]! + slots[i]!) / 2;
        const p = [side.a[0] + side.u[0] * s + side.n[0] * 0.5, side.a[1] + side.u[1] * s + side.n[1] * 0.5];
        m.box(p[0]!, -0.5, p[1]!, side.n[0] === 0 ? 0.8 : 1.0, H - 1.5, side.n[0] === 0 ? 1.0 : 0.8, C.sandstoneDark, stone);
      }
    }
    // Tower and spire on the front.
    const tw = 6, th = 22;
    const tz = d / 2 - 3;
    const tr: P2[] = lotRing(tw, tw).map(([x, z]) => [x, z + tz] as P2);
    block(m, tr, -0.5, th, stone, 0.14);
    const tf = edges(tr);
    windowAt(m, tf[0]!, tw / 2, 0, { w: 2.0, h: 3.6, sill: 0, spacing: 1, glass: C.timber, frame: C.sandstoneDark, frameW: 0.3, head: 'pointed' });
    for (const side of tf) {
      windowAt(m, side, tw / 2, th - 5.5, { w: 1.4, h: 3, sill: 0, spacing: 1, glass: C.charcoal, frame: C.sandstoneDark, frameW: 0.2, head: 'pointed' });
      band(m, side, th - 0.6, 0.6, C.sandstoneDark, 0.15);
    }
    for (const [x, z] of tr) m.box(x, th, z, 0.8, 1.6, 0.8, C.sandstoneDark);
    m.cylinder(0, th, tz, tw * 0.62, 16, 8, C.slate, C.slate, 0.05);
    // Rose window on the nave gable above the tower roofline is hidden; a pointed window on each side gable.
    windowAt(m, e[2]!, w / 2, H - 4, { w: 2.4, h: 4, sill: 0, spacing: 1, glass: C.glassBlue, frame: C.sandstoneDark, frameW: 0.25, head: 'pointed' });
    return th + 16;
  },
};

export const AU_ARCHETYPES: readonly Archetype[] = [terrace, cottage, federation, pub, warehouse, artDeco, walkup, apartments, glassTower, precastTower, wharf, church];

export const AU_LIBRARY = registerLibrary({ region: 'au', name: 'Sydney', archetypes: AU_ARCHETYPES });

export type { BuildArgs };
