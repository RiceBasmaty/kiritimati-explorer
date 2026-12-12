/**
 * Photo mode: deterministic scene setups used by `npm run shots` to review
 * the art direction. Load the game with `?shot=<preset>`; when the scene has
 * settled, `window.__shotReady` holds frame stats for the report.
 */
import type { Game } from '../core/Game';
import type { CameraPose } from '../camera/ChaseCamera';
import { DEG } from '../core/math';

/** Sydney's authoring frame is rotated -35°; convert authoring (x, z) to world. */
const SYD_C = Math.cos(-35 * DEG);
const SYD_S = Math.sin(-35 * DEG);
const syd = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x: x * SYD_C - z * SYD_S, y, z: x * SYD_S + z * SYD_C });

const NORFOLK = { x: 650, z: -320 };

export interface ShotPreset {
  name: string;
  description: string;
  boat: { x: number; z: number; headingDeg: number; sail: number };
  /** Seconds to sail before the shot (builds the wake and lets the sail fill). */
  simulate: number;
  camera: { kind: 'chase'; yaw: number; pitch: number; distance: number } | ({ kind: 'fixed' } & CameraPose);
  hud: boolean;
}

export const SHOT_PRESETS: readonly ShotPreset[] = [
  {
    name: 'sydney-harbour-wide',
    description: 'Wide establishing shot of the harbour: Opera House, bridge, skyline',
    boat: { ...xz(syd(-5, 0, -22)), headingDeg: 235, sail: 1 },
    simulate: 6,
    camera: { kind: 'fixed', position: syd(55, 34, -48), target: syd(-75, 8, 12), fov: 50 },
    hud: false,
  },
  {
    name: 'boat-chase',
    description: 'Close chase camera on a beam reach, wake and sail visible',
    boat: { x: 200, z: -190, headingDeg: 25, sail: 1 },
    simulate: 10,
    camera: { kind: 'chase', yaw: 0.75, pitch: -0.12, distance: 16 },
    hud: true,
  },
  {
    name: 'coast-top-down',
    description: 'Looking down on an island: beach, reef ring, shore foam',
    boat: { x: NORFOLK.x - 70, z: NORFOLK.z + 30, headingDeg: 30, sail: 1 },
    simulate: 6,
    camera: { kind: 'fixed', position: { x: NORFOLK.x - 55, y: 150, z: NORFOLK.z + 95 }, target: { x: NORFOLK.x - 8, y: 0, z: NORFOLK.z + 4 }, fov: 50 },
    hud: false,
  },
  {
    name: 'ocean-horizon',
    description: 'Open ocean looking toward the low sun: glint streak, clouds, haze',
    boat: { x: 380, z: -700, headingDeg: 292, sail: 1 },
    simulate: 8,
    camera: { kind: 'chase', yaw: 0.25, pitch: -0.12, distance: 20 },
    hud: false,
  },
  {
    name: 'island-approach',
    description: 'Sailing toward an island from the west',
    boat: { x: NORFOLK.x - 135, z: NORFOLK.z + 62, headingDeg: 62, sail: 1 },
    simulate: 8,
    camera: { kind: 'chase', yaw: 0.38, pitch: 0.02, distance: 24 },
    hud: false,
  },
];

function xz(p: { x: number; z: number }): { x: number; z: number } {
  return { x: p.x, z: p.z };
}

declare global {
  interface Window {
    __shotReady?: { name: string; frameMs: number; drawCalls: number; triangles: number; quality: string };
  }
}

const nextFrame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));

export async function runPhotoMode(game: Game, name: string): Promise<void> {
  const preset = SHOT_PRESETS.find((p) => p.name === name);
  if (!preset) throw new Error(`Unknown shot preset "${name}". Options: ${SHOT_PRESETS.map((p) => p.name).join(', ')}`);
  game.setHudVisible(preset.hud);
  game.boat.place(preset.boat.x, preset.boat.z, preset.boat.headingDeg * DEG);
  game.boat.state.sail = preset.boat.sail;
  game.scriptedInput = { steer: 0, sail: 0 };

  // Stream in nearby islands before simulating so collisions and seabed exist.
  game.islands.update(0, 0, preset.boat.x, preset.boat.z);
  await game.islands.settled();
  game.fastForward(preset.simulate, { steer: 0, sail: 0 });

  if (preset.camera.kind === 'fixed') game.chase.override = preset.camera;
  else game.chase.setOrbit(preset.camera.yaw, preset.camera.pitch, preset.camera.distance);

  // Let the camera settle and shaders compile, then measure.
  for (let i = 0; i < 40; i++) await nextFrame();
  const t0 = performance.now();
  const N = 30;
  for (let i = 0; i < N; i++) await nextFrame();
  const frameMs = (performance.now() - t0) / N;
  window.__shotReady = { name, frameMs, drawCalls: game.stats.drawCalls, triangles: game.stats.triangles, quality: game.quality.level.name };
}
