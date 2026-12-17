/**
 * Photo mode: deterministic scene setups used by `npm run shots` to review
 * the art direction. Load the game with `?shot=<preset>`; when the scene has
 * settled, `window.__shotReady` holds frame stats for the report.
 *
 * Presets are in world metres (x east, z south). Presets at places come back
 * with the world loader (docs/world/world.json).
 */
import type { Game } from '../core/Game';
import type { CameraPose } from '../camera/ChaseCamera';
import * as THREE from 'three';
import { DEG } from '../core/math';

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

export async function runPhotoMode(game: Game, name: string): Promise<void> {
  const preset = SHOT_PRESETS.find((p) => p.name === name);
  if (!preset) throw new Error(`Unknown shot preset "${name}". Options: ${SHOT_PRESETS.map((p) => p.name).join(', ')}`);
  game.setHudVisible(preset.hud);
  game.boat.place(preset.boat.x, preset.boat.z, preset.boat.headingDeg * DEG);
  game.boat.state.sail = preset.boat.sail;
  game.scriptedInput = { steer: 0, sail: 0 };

  // Stream in what the shot needs before simulating, so collisions and seabed exist.
  if (preset.camera.kind === 'fixed') game.world.update(0, 0, preset.camera.target.x, preset.camera.target.z);
  game.world.update(0, 0, preset.boat.x, preset.boat.z);
  await game.world.settled();
  game.fastForward(preset.simulate, { steer: 0, sail: 0 });

  if (preset.camera.kind === 'fixed') game.chase.override = preset.camera;
  else game.chase.setOrbit(preset.camera.yaw, preset.camera.pitch, preset.camera.distance);

  if (preset.noFog && game.scene.fog instanceof THREE.Fog) {
    game.scene.fog.near = 1e5;
    game.scene.fog.far = 2e5;
    // The ocean grid follows the boat and is sized for chase views; cover the whole frame.
    game.ocean.mesh.scale.setScalar(2.5);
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
