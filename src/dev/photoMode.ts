/**
 * Photo mode: deterministic scene setups used by `npm run shots` to review
 * the art direction. Load the game with `?shot=<preset>`; when the scene has
 * settled, `window.__shotReady` holds frame stats for the report.
 *
 * Presets are in world metres (x east, z south). Presets at places come back
 * with the world loader (docs/world/world.json).
 */
import { VEHICLES, type VehicleId } from '../vehicles/registry';
import type { Game } from '../core/Game';
import type { CameraPose } from '../camera/ChaseCamera';
import * as THREE from 'three';
import { DEG } from '../core/math';
import { showcasePreset } from './showcase';
import { OpenWorld } from '../world/OpenWorld';

interface Point {
  x: number;
  y: number;
  z: number;
}

export interface ShotPreset {
  name: string;
  description: string;
  boat: { x: number; z: number; headingDeg: number; sail: number };
  /** Seconds to sail before the shot (builds the wake and lets the sail fill). */
  simulate: number;
  camera: { kind: 'chase'; yaw: number; pitch: number; distance: number } | ({ kind: 'fixed' } & CameraPose);
  hud: boolean;
  /** Disable distance fog (for map-like overhead views). */
  noFog?: boolean;
  /** A vehicle parked exactly here (world metres) and driven, e.g. the 4x4 in a lake's shallows. */
  vehicle?: { id: VehicleId; x: number; z: number; headingDeg: number };
}

export const SHOT_PRESETS: readonly ShotPreset[] = [
  {
    name: 'boat-chase',
    description: 'Close chase camera on a beam reach, wake and sail visible',
    boat: { x: 0, z: 0, headingDeg: 25, sail: 1 },
    simulate: 10,
    camera: { kind: 'chase', yaw: 0.75, pitch: -0.12, distance: 16 },
    hud: true,
  },
  {
    name: 'ocean-horizon',
    description: 'Open ocean looking toward the low sun: glint streak, clouds, haze',
    boat: { x: 0, z: 0, headingDeg: 292, sail: 1 },
    simulate: 8,
    camera: { kind: 'chase', yaw: 0.25, pitch: -0.12, distance: 20 },
    hud: false,
  },
];

declare global {
  interface Window {
    __shotReady?: { name: string; frameMs: number; drawCalls: number; triangles: number; quality: string; camera?: CameraPose; geometries?: number; textures?: number };
  }
}

const nextFrame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));

/** A fixed camera pose from two points. */
export function fixedCamera(position: Point, target: Point, fov = 50): ShotPreset['camera'] {
  return { kind: 'fixed', position, target, fov };
}

/**
 * Presets at places, built from world.json at run time:
 * - `place:<id>:top[:x0,y0,x1,y1]` straight down over the place (or a place-local box), no fog;
 * - `place:<id>:eye[:<stop name>]` standing at a stop (default the first), eyes 1.7 m above the
 *   ground, looking towards the place's centre or, from the centre, along the land;
 * - `place:<id>:view:x,y,h,tx,ty,th[:<vehicle>@vx,vy,deg]` a free pose in place-local metres (x east,
 *   y south), the eye h metres above the ground at (x, y), looking at th metres above the ground at
 *   (tx, ty); optionally with a vehicle (registry id) parked at (vx, vy), heading deg.
 */
function placePreset(game: Game, name: string): ShotPreset | null {
  const m = /^place:([a-z]+):(top|eye|view)(?::(.+))?$/.exec(name);
  const w = game.world;
  if (!m || !(w instanceof OpenWorld)) return null;
  const [, id, kind, arg] = m;
  const p = w.place(id!);
  if (!p) throw new Error(`No place "${id}" in world.json`);
  const spawn = w.spawnNear(p.id) ?? { x: p.x, z: p.y, heading: 0 };
  const boat = { x: spawn.x, z: spawn.z, headingDeg: (spawn.heading / Math.PI) * 180, sail: 0 };
  if (kind === 'top') {
    const box = arg ? arg.split(',').map(Number) : p.bounds;
    const [x0, y0, x1, y1] = box as [number, number, number, number];
    const cx = p.x + (x0 + x1) / 2, cz = p.y + (y0 + y1) / 2;
    // Vertical field of view 50°, 16:9 frame: fit the box's height, or its width.
    const tall = Math.max(y1 - y0, ((x1 - x0) * 9) / 16) * 1.08;
    const hgt = tall / 2 / Math.tan((25 * Math.PI) / 180);
    return {
      name,
      description: `${p.name} from above`,
      boat,
      simulate: 1,
      camera: { kind: 'fixed', position: { x: cx, y: hgt, z: cz }, target: { x: cx, y: 0, z: cz }, fov: 50, up: { x: 0, y: 0, z: -1 }, far: hgt * 2 },
      hud: false,
      noFog: true,
    };
  }
  const gy = (x: number, z: number): number => Math.max(0, w.groundAt(x, z) ?? 0);
  if (kind === 'view') {
    const [pose = '', veh] = (arg ?? '').split(':');
    const [x, y, h, tx, ty, th] = pose.split(',').map(Number) as [number, number, number, number, number, number];
    const vm = veh ? /^([a-z]+)@(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(veh) : null;
    if (veh && (!vm || !(vm[1]! in VEHICLES))) throw new Error(`Bad vehicle "${veh}" (want <id>@x,y,deg)`);
    const px = p.x + x, pz = p.y + y, qx = p.x + tx, qz = p.y + ty;
    return {
      name,
      description: `${p.name}, free view`,
      boat,
      simulate: 1,
      camera: { kind: 'fixed', position: { x: px, y: gy(px, pz) + h, z: pz }, target: { x: qx, y: gy(qx, qz) + th, z: qz }, fov: 60 },
      hud: false,
      ...(vm ? { vehicle: { id: vm[1] as VehicleId, x: p.x + Number(vm[2]), z: p.y + Number(vm[3]), headingDeg: Number(vm[4]) } } : {}),
    };
  }
  const stop = (arg ? p.stops.find((s) => s.name === decodeURIComponent(arg)) : p.stops[0]) ?? p.stops[0]!;
  const sx = p.x + stop.x, sz = p.y + stop.y;
  // Face the highest peak (or the middle of the place, or along the land from the middle).
  const peaks = w.placeTerrain(p.id)?.file.peaks ?? [];
  const top = peaks.reduce<(typeof peaks)[number] | null>((a, b) => (!a || b.gameM > a.gameM ? b : a), null);
  let tx = top ? p.x + top.x : p.x, tz = top ? p.y + top.y : p.y;
  if (Math.hypot(tx - sx, tz - sz) < 120) [tx, tz] = [sx + 300, sz];
  const dir = Math.hypot(tx - sx, tz - sz);
  const lx = sx + ((tx - sx) / dir) * 250, lz = sz + ((tz - sz) / dir) * 250;
  return {
    name,
    description: `${p.name}, standing at ${stop.name}`,
    boat,
    simulate: 1,
    camera: { kind: 'fixed', position: { x: sx, y: gy(sx, sz) + 1.7, z: sz }, target: { x: lx, y: gy(lx, lz) + 1.7, z: lz }, fov: 60 },
    hud: false,
  };
}

/**
 * The fixed review views, the same every round (place-local metres; see placePreset).
 * DESIGN: chosen from the data: the pass is the main road with the most relief within 250 m
 * (the road west from Christchurch, VERIFY that it is Arthur's Pass); the Tekapo shallows are
 * 0.3 m deep; Betio has the lagoon 12 m north.
 */
export const REVIEW_VIEWS: Readonly<Record<string, string>> = {
  'review:1': 'place:nz:eye:Christchurch',
  'review:2': 'place:nz:view:-614,1110,1.7,-732,1202,12',
  'review:3': 'place:nz:view:-793,1687,2.6,-783,1662,0.8:jeep@-786,1670,70',
  'review:4': 'place:nz:view:-1776,2274,95,-1536,2174,0',
  'review:5': 'place:nz:top:-2399,-142,717,3079',
  'review:6': 'place:tarawa:view:-427,436,1.7,-416,408,0.6:moped@-419,423,80',
  'review:road-near': 'place:nz:view:45,1219,1.7,52,1205,0',
  'review:road-mid': 'place:nz:view:62,1232,12,50,1206,0',
  'review:road-far': 'place:nz:view:140,1290,60,50,1206,0',
};

export async function runPhotoMode(game: Game, requested: string): Promise<void> {
  const name = REVIEW_VIEWS[requested] ?? requested;
  if ((name.startsWith('place:') || name.startsWith('show:')) && game.world instanceof OpenWorld) {
    // Ground heights for the eye-level pose need the place loaded first.
    const id = name.startsWith('show:') ? ({ 'show:boat': 'norfolk', 'show:cars': 'nz', 'show:moped': 'tarawa' } as Record<string, string>)[name] ?? '' : name.split(':')[1]!;
    const s = game.world.spawnNear(id);
    // Move the boat first: the world streams around it every frame.
    if (s) {
      game.boat.place(s.x, s.z, s.heading);
      game.world.update(1, 0, s.x, s.z);
    }
    await game.world.settled();
  }
  const preset = SHOT_PRESETS.find((p) => p.name === name) ?? (name.startsWith('show:') ? await showcasePreset(game, name) : placePreset(game, name));
  if (!preset) throw new Error(`Unknown shot preset "${name}". Options: ${SHOT_PRESETS.map((p) => p.name).join(', ')}`);
  game.setHudVisible(preset.hud);
  game.boat.place(preset.boat.x, preset.boat.z, preset.boat.headingDeg * DEG);
  game.boat.state.sail = preset.boat.sail;
  game.scriptedInput = { steer: 0, sail: 0 };

  // Stream in what the shot needs before simulating, so collisions and seabed exist.
  // The world streams around the player: for an eye-level shot that is where the camera stands.
  const focus = preset.camera.kind === 'fixed' && !preset.noFog ? preset.camera.position : preset.boat;
  game.world.update(1, 0, focus.x, focus.z);
  await game.world.settled();
  game.fastForward(preset.simulate, { steer: 0, sail: 0 });
  if (preset.camera.kind === 'fixed' && !preset.noFog) {
    game.streamFocus = { x: preset.camera.position.x, z: preset.camera.position.z };
    game.world.update(1, 0, game.streamFocus.x, game.streamFocus.z);
    await game.world.settled();
  }
  // Plants and rocks around the focus too (the game loop keeps the world updating).
  if (game.world instanceof OpenWorld && !preset.noFog) await game.world.vegetation.settled();

  if (preset.vehicle) {
    const v = preset.vehicle;
    game.parkVehicle(v.id, v.x, v.z, v.headingDeg * DEG, { exact: true });
    await game.driving?.ready;
  }
  if (preset.camera.kind === 'fixed') game.chase.override = preset.camera;
  else game.chase.setOrbit(preset.camera.yaw, preset.camera.pitch, preset.camera.distance);

  if (preset.noFog && game.scene.fog instanceof THREE.Fog) {
    game.scene.fog.near = 1e5;
    game.scene.fog.far = 2e5;
    // The ocean grid follows the boat and is sized for chase views; cover the whole frame.
    const camY = preset.camera.kind === 'fixed' ? preset.camera.position.y : 0;
    game.ocean.mesh.scale.setScalar(Math.max(2.5, camY / 1200));
    game.seabed.setSize(Math.max(4000, (preset.camera.kind === 'fixed' ? preset.camera.position.y : 0) * 1.2));
    game.lighting.setShadowMapSize(0);
    game.culler.factor = 100;
  }

  // Let the camera settle and shaders compile, then measure.
  for (let i = 0; i < 40; i++) await nextFrame();
  const t0 = performance.now();
  const N = 30;
  for (let i = 0; i < N; i++) await nextFrame();
  const frameMs = (performance.now() - t0) / N;
  window.__shotReady = {
    name,
    frameMs,
    drawCalls: game.stats.drawCalls,
    triangles: game.stats.triangles,
    quality: game.quality.level.name,
    geometries: game.renderer.info.memory.geometries,
    textures: game.renderer.info.memory.textures,
    ...(preset.camera.kind === 'fixed' ? { camera: preset.camera } : {}),
  };
}
