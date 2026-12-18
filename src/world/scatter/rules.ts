/**
 * Scatter rules: which plants and rocks grow where, per landscape type (the palette's name).
 * Seeded: the same place always grows the same. Everything here is a labelled placeholder
 * until "Claude chat: models" delivers the real plants and rocks (GAME-PLAN: engine uses
 * labelled placeholders). Species choices are VERIFY with Dmitry.
 *
 * Two layers:
 * - `grass`: small clumps in 32 m cells near the camera (grass, tussock);
 * - `big`: shrubs, trees and rocks in 128 m cells out to `far`.
 */
import type { Ground } from './ground';
import { Surface } from '../terrain/PlaceTerrain';
import { smoothstep as smooth } from '../terrain/noise';

export type ScatterLayer = 'grass' | 'big';

/** The placeholder shape a kind is drawn with (see scatter/placeholders.ts). */
export type ScatterShape = 'grass' | 'tussock' | 'broadleaf' | 'conifer' | 'palm' | 'pandanus' | 'cabbage' | 'shrub' | 'flax' | 'boulder' | 'rubble';

export interface ScatterKind {
  id: string;
  /** Shown on the placeholder and in the models-needed list. */
  label: string;
  shape: ScatterShape;
  layer: ScatterLayer;
  /** Tries are made on a jittered grid this far apart (m). */
  spacing: number;
  /** Chance (0..1) of a try growing here. `cluster` is a 0..1 patch noise for groves. */
  chance(g: Ground, cluster: number): number;
  /** Scale range (1 = the placeholder's design size). */
  scale: [number, number];
  /** Keep this far clear of road and track edges (m). */
  clear: number;
  /** Keep this far from stop centres (m). */
  stopClear: number;
  /** Obstacle radius at scale 1 (m), for vehicles and walking. None: drive through. */
  collider?: number;
  castShadow: boolean;
  /** Full mesh within, simple mesh beyond, impostor beyond `mid`, nothing beyond `far` (m). */
  near: number;
  mid: number;
  far: number;
  /** Colour variation (multiplier range on the shape's own colours). */
  shade: [number, number];
}

/** Edges of the painted road (asphalt plus shoulder) and track (ruts), from the shader. */
const ROAD_EDGE = 4.9;
const TRACK_EDGE = 1.95;

/** Plain grass ground: no rock, scree, snow, sand, shore, water, road or track paint. */
const grassy = (g: Ground): number =>
  g.water || g.surface === Surface.Road
    ? 0
    : (1 - g.rock) * (1 - smooth(0.1, 0.5, g.scree)) * (1 - g.snow) * (1 - g.sand) * (1 - g.gravel) * (1 - g.mud * 0.9) * (1 - g.dirt * 1.4);

const GRASS: ScatterKind = {
  id: 'grass',
  label: 'Grass clump',
  shape: 'grass',
  layer: 'grass',
  spacing: 0.9,
  // Thinner where tussock takes over; a strip down the middle of farm tracks.
  chance: (g) => grassy(g) * (1 - g.tussock * 0.8) * (g.track < 0.45 ? 0.8 : smooth(TRACK_EDGE + 0.1, TRACK_EDGE + 0.6, g.track)) * smooth(ROAD_EDGE, ROAD_EDGE + 0.8, g.road) * (1 - smooth(0.12, 0.2, g.slope)),
  scale: [0.7, 1.3],
  clear: 0,
  stopClear: 0,
  castShadow: false,
  near: 45,
  mid: 45,
  far: 45,
  shade: [0.85, 1.12],
};

const TUSSOCK: ScatterKind = {
  id: 'tussock',
  label: 'Tussock (snow tussock / Chionochloa, VERIFY)',
  shape: 'tussock',
  layer: 'grass',
  spacing: 1.8,
  chance: (g) => grassy(g) * smooth(0.25, 0.6, g.tussock) * 0.75 * smooth(TRACK_EDGE, TRACK_EDGE + 1, g.track) * smooth(ROAD_EDGE + 0.5, ROAD_EDGE + 2, g.road) * (1 - smooth(0.16, 0.24, g.slope)),
  scale: [0.7, 1.35],
  clear: 0.5,
  stopClear: 0,
  castShadow: false,
  near: 70,
  mid: 70,
  far: 70,
  shade: [0.85, 1.1],
};

const BOULDER: ScatterKind = {
  id: 'boulder',
  label: 'Boulder (greywacke, VERIFY)',
  shape: 'boulder',
  layer: 'big',
  spacing: 12,
  chance: (g) => (g.water ? 0 : Math.max(g.scree * 0.35, smooth(5, 30, g.mountain) * 0.08 * (1 - g.snow), 0.012 * grassy(g))),
  scale: [0.6, 2.2],
  clear: 3,
  stopClear: 20,
  collider: 0.9,
  castShadow: true,
  near: 120,
  mid: 450,
  far: 900,
  shade: [0.85, 1.15],
};

const RUBBLE: ScatterKind = {
  id: 'rubble',
  label: 'Stones',
  shape: 'rubble',
  layer: 'big',
  spacing: 6,
  chance: (g) => (g.water ? 0 : Math.max(g.scree * 0.5, g.gravel * 0.25 * smooth(1, 4, g.toWater))),
  scale: [0.6, 1.4],
  clear: 1,
  stopClear: 8,
  castShadow: false,
  near: 40,
  mid: 120,
  far: 120,
  shade: [0.85, 1.15],
};

/** South Island: tussock basins, pasture, beech on the wetter range flanks (VERIFY). */
const ALPINE: ScatterKind[] = [
  GRASS,
  TUSSOCK,
  {
    id: 'beech',
    label: 'Beech tree (Nothofagus, VERIFY)',
    shape: 'broadleaf',
    layer: 'big',
    spacing: 8,
    // Groves on range flanks and valley sides, thinning out into the dry basins.
    chance: (g, c) => grassy(g) * smooth(0.5, 0.7, c + g.moist * 0.25 + smooth(4, 20, g.mountain) * 0.15) * (1 - smooth(0.25, 0.32, g.slope)) * (1 - g.tussock * 0.7) * smooth(3, 12, g.h) * 0.8,
    scale: [0.75, 1.3],
    clear: 4,
    stopClear: 30,
    collider: 0.45,
    castShadow: true,
    near: 110,
    mid: 260,
    far: 1600,
    shade: [0.85, 1.12],
  },
  {
    id: 'cabbage-tree',
    label: 'Cabbage tree (tī kōuka, VERIFY)',
    shape: 'cabbage',
    layer: 'big',
    spacing: 16,
    chance: (g) => grassy(g) * (1 - smooth(25, 45, g.h)) * (0.05 + 0.25 * (1 - smooth(10, 60, g.toWater))) * (1 - smooth(0.15, 0.22, g.slope)),
    scale: [0.8, 1.25],
    clear: 3,
    stopClear: 20,
    collider: 0.25,
    castShadow: true,
    near: 90,
    mid: 300,
    far: 900,
    shade: [0.9, 1.1],
  },
  {
    id: 'flax',
    label: 'Flax (harakeke, VERIFY)',
    shape: 'flax',
    layer: 'big',
    spacing: 5,
    chance: (g) => (g.water ? 0 : (1 - smooth(4, 22, g.toWater)) * 0.45 * (1 - g.rock) * (1 - g.snow) * smooth(TRACK_EDGE, TRACK_EDGE + 1, g.track)),
    scale: [0.7, 1.3],
    clear: 1.5,
    stopClear: 12,
    castShadow: true,
    near: 70,
    mid: 220,
    far: 420,
    shade: [0.88, 1.12],
  },
  {
    id: 'matagouri',
    label: 'Matagouri shrub (VERIFY)',
    shape: 'shrub',
    layer: 'big',
    spacing: 7,
    chance: (g, c) => grassy(g) * (0.015 + 0.12 * smooth(0.55, 0.75, 1 - c) * (1 - g.moist)) * (1 - smooth(0.2, 0.28, g.slope)),
    scale: [0.6, 1.4],
    clear: 2,
    stopClear: 15,
    castShadow: true,
    near: 70,
    mid: 240,
    far: 520,
    shade: [0.85, 1.15],
  },
  BOULDER,
  RUBBLE,
];

/** Norfolk-type: Norfolk pines along the cliffs and paddocks (VERIFY). */
const PINE_CLIFF: ScatterKind[] = [
  GRASS,
  {
    id: 'norfolk-pine',
    label: 'Norfolk Island pine (VERIFY)',
    shape: 'conifer',
    layer: 'big',
    spacing: 14,
    chance: (g, c) => grassy(g) * (0.06 + 0.5 * smooth(0.55, 0.75, c)) * (1 - smooth(0.25, 0.32, g.slope)) * smooth(4, 14, g.coast),
    scale: [0.8, 1.4],
    clear: 4,
    stopClear: 30,
    collider: 0.5,
    castShadow: true,
    near: 130,
    mid: 280,
    far: 1600,
    shade: [0.88, 1.1],
  },
  {
    id: 'coast-shrub',
    label: 'Coastal shrub (VERIFY)',
    shape: 'shrub',
    layer: 'big',
    spacing: 7,
    chance: (g) => grassy(g) * (0.03 + 0.25 * (1 - smooth(10, 60, g.coast))),
    scale: [0.6, 1.3],
    clear: 2,
    stopClear: 15,
    castShadow: true,
    near: 70,
    mid: 240,
    far: 520,
    shade: [0.85, 1.15],
  },
  BOULDER,
];

/** Atolls: coconut palms over the islets, pandanus, beach scrub (VERIFY). */
const ATOLL: ScatterKind[] = [
  // Dune grass back from the waterline, thinning toward the beach.
  { ...GRASS, chance: (g) => GRASS.chance(g, 0) * 0.5 * smooth(6, 16, g.coast) },
  {
    id: 'coconut',
    label: 'Coconut palm (VERIFY)',
    shape: 'palm',
    layer: 'big',
    spacing: 7,
    chance: (g, c) => (g.water ? 0 : smooth(5, 12, g.coast) * (0.25 + 0.5 * smooth(0.4, 0.65, c)) * (1 - g.sand * 0.6)),
    scale: [0.8, 1.25],
    clear: 3,
    stopClear: 25,
    collider: 0.25,
    castShadow: true,
    near: 110,
    mid: 260,
    far: 1400,
    shade: [0.88, 1.1],
  },
  {
    id: 'pandanus',
    label: 'Pandanus (VERIFY)',
    shape: 'pandanus',
    layer: 'big',
    spacing: 11,
    chance: (g) => (g.water ? 0 : smooth(4, 9, g.coast) * 0.18),
    scale: [0.8, 1.2],
    clear: 3,
    stopClear: 20,
    collider: 0.3,
    castShadow: true,
    near: 90,
    mid: 300,
    far: 800,
    shade: [0.9, 1.1],
  },
  {
    id: 'beach-scrub',
    label: 'Beach scrub (Scaevola, VERIFY)',
    shape: 'shrub',
    layer: 'big',
    spacing: 5,
    chance: (g) => (g.water ? 0 : smooth(3, 6, g.coast) * (1 - smooth(10, 18, g.coast)) * 0.5),
    scale: [0.6, 1.2],
    clear: 2,
    stopClear: 12,
    castShadow: true,
    near: 70,
    mid: 220,
    far: 480,
    shade: [0.88, 1.12],
  },
  { ...RUBBLE, id: 'coral-rubble', label: 'Coral rubble', chance: (g) => (g.water ? 0 : g.sand * 0.05 * smooth(1, 3, g.coast)) },
];

export const SCATTER: Readonly<Record<string, readonly ScatterKind[]>> = {
  alpine: ALPINE,
  'pine-cliff': PINE_CLIFF,
  atoll: ATOLL,
};

/** Cell sizes (m) per layer; the grass layer is only kept near the camera. */
export const CELL: Readonly<Record<ScatterLayer, number>> = { grass: 32, big: 128 };
/** Ground grid spacing per layer (m). */
export const GRID: Readonly<Record<ScatterLayer, number>> = { grass: 2, big: 8 };
/** Floats per instance: x, y (place-local), h, rotation, scale, r, g, b. */
export const STRIDE = 8;
