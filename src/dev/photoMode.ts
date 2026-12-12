/**
 * Photo mode: deterministic scene setups used by `npm run shots` to review
 * the art direction. Load the game with `?shot=<preset>`; when the scene has
 * settled, `window.__shotReady` holds frame stats for the report.
 */
import type { Game } from '../core/Game';
import type { CameraPose } from '../camera/ChaseCamera';
import * as THREE from 'three';
import { DEG } from '../core/math';
import { PLACES } from '../data/places';
import type { Projection } from '../world/projection';
import { IslandData, loadChart } from '../world/worldData';

/**
 * Sydney presets are written in real coordinates (lon, lat, height in game
 * units) and resolved through the baked island's projection, so they stay
 * valid whatever the lens parameters.
 */
interface GeoPoint {
  lon: number;
  lat: number;
  y: number;
}
type At = GeoPoint | { x: number; y: number; z: number };

const NORFOLK = { x: 650, z: -320 };

export interface ShotPreset {
  name: string;
  description: string;
  boat: { at: At | { x: number; z: number }; headingDeg: number; sail: number };
  /** Seconds to sail before the shot (builds the wake and lets the sail fill). */
  simulate: number;
  camera: { kind: 'chase'; yaw: number; pitch: number; distance: number } | { kind: 'fixed'; position: At; target: At; fov?: number; up?: THREE.Vector3Like; far?: number };
  hud: boolean;
  /** Open the navigation chart (with an optional waypoint) for the shot. */
  chart?: { waypoint?: { x: number; z: number } };
  /** Disable distance fog (for map-like overhead views). */
  noFog?: boolean;
}

/** Vertical field of view of the top-down island shots. */
export const TOPDOWN_FOV = 30;

/**
 * `topdown-<placeId>`: a straight-down view centred on the island's game
 * position, north up, framed to its chart radius. On the y = 0 plane the
 * image is an exact linear map, which `npm run geocheck` relies on.
 */
async function topDownPreset(name: string): Promise<ResolvedPreset | null> {
  const id = name.slice('topdown-'.length);
  const place = PLACES.find((p) => p.id === id);
  if (!place) return null;
  const chart = await loadChart();
  const cp = chart.places[id];
  let [x, z] = place.gamePos;
  let radius = Math.max(60, cp?.radius ?? 120) * 1.08;
  const flat = cp ? cp.coast.flat().concat(cp.reef.flat()) : [];
  if (flat.length) {
    // Frame the whole outline (the anchor is the port, not the island's centre).
    const xs = flat.filter((_, i) => i % 2 === 0), zs = flat.filter((_, i) => i % 2 === 1);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    x = (x0 + x1) / 2;
    z = (z0 + z1) / 2;
    const aspect = innerWidth / innerHeight;
    radius = Math.max((z1 - z0) / 2, (x1 - x0) / 2 / aspect) * 1.08 + 10;
  }
  const h = radius / Math.tan((TOPDOWN_FOV / 2) * DEG);
  return {
    name,
    description: `Top-down view of ${place.name}`,
    boat: { x: x + radius * 1.15, z: z + radius * 0.9, headingDeg: 0, sail: 0 },
    simulate: 1,
    camera: { kind: 'fixed', position: { x, y: h, z }, target: { x, y: 0, z }, up: { x: 0, y: 0, z: -1 }, fov: TOPDOWN_FOV, far: h + 400 },
    hud: false,
    noFog: true,
  };
}

const geo = (lon: number, lat: number, y = 0): GeoPoint => ({ lon, lat, y });

export const SHOT_PRESETS: readonly ShotPreset[] = [
  {
    name: 'sydney-harbour-wide',
    description: 'High establishing shot over the inner harbour: Opera House, Bridge, CBD',
    boat: { at: geo(151.2172, -33.8545), headingDeg: 250, sail: 1 },
    simulate: 6,
    camera: { kind: 'fixed', position: geo(151.2330, -33.8475, 62), target: geo(151.2110, -33.8570, 2), fov: 50 },
    hud: false,
  },
  {
    name: 'circular-quay-wide',
    description: 'Spawn view: Sydney Cove and Circular Quay, Opera House left, Bridge right',
    boat: { at: geo(151.2106, -33.8572), headingDeg: 190, sail: 0.4 },
    simulate: 4,
    camera: { kind: 'fixed', position: geo(151.2128, -33.8528, 26), target: geo(151.2098, -33.8608, 3), fov: 55 },
    hud: false,
  },
  {
    name: 'opera-bridge-water',
    description: 'From the water east of Bennelong Point: Opera House with the Bridge behind',
    boat: { at: geo(151.2178, -33.8556), headingDeg: 285, sail: 1 },
    simulate: 6,
    camera: { kind: 'fixed', position: geo(151.2215, -33.8562, 7), target: geo(151.2110, -33.8545, 7), fov: 50 },
    hud: false,
  },
  {
    name: 'heads-exit',
    description: 'Sailing out through North and South Head into the Pacific',
    boat: { at: geo(151.2905, -33.8290), headingDeg: 40, sail: 1 },
    simulate: 8,
    // Looking back from ahead of the boat so the Heads frame it.
    camera: { kind: 'chase', yaw: 2.7, pitch: -0.02, distance: 30 },
    hud: true,
  },
  {
    name: 'nav-chart',
    description: 'Navigation chart after leaving Sydney, with a waypoint toward Norfolk Island',
    boat: { at: geo(151.2905, -33.8290), headingDeg: 40, sail: 1 },
    simulate: 40,
    camera: { kind: 'chase', yaw: 0, pitch: -0.1, distance: 20 },
    hud: true,
    chart: { waypoint: { x: 560, z: -260 } },
  },
  {
    name: 'boat-chase',
    description: 'Close chase camera on a beam reach, wake and sail visible',
    boat: { at: { x: 200, z: -190 }, headingDeg: 25, sail: 1 },
    simulate: 10,
    camera: { kind: 'chase', yaw: 0.75, pitch: -0.12, distance: 16 },
    hud: true,
  },
  {
    name: 'coast-top-down',
    description: 'Looking down on a coast: beach, reef, shore foam (Kingston, Norfolk Island)',
    boat: { at: { x: NORFOLK.x - 20, z: NORFOLK.z + 40 }, headingDeg: 80, sail: 1 },
    simulate: 6,
    camera: { kind: 'fixed', position: { x: NORFOLK.x - 15, y: 110, z: NORFOLK.z + 90 }, target: { x: NORFOLK.x, y: 0, z: NORFOLK.z + 5 }, fov: 50 },
    hud: false,
  },
  {
    name: 'ocean-horizon',
    description: 'Open ocean looking toward the low sun: glint streak, clouds, haze',
    boat: { at: { x: 380, z: -700 }, headingDeg: 292, sail: 1 },
    simulate: 8,
    camera: { kind: 'chase', yaw: 0.25, pitch: -0.12, distance: 20 },
    hud: false,
  },
  {
    name: 'island-approach',
    description: 'Sailing toward Norfolk Island from the south-west',
    boat: { at: { x: NORFOLK.x - 110, z: NORFOLK.z + 70 }, headingDeg: 40, sail: 1 },
    simulate: 8,
    camera: { kind: 'chase', yaw: 0.38, pitch: 0.02, distance: 24 },
    hud: false,
  },
];

/** Resolve geo points (Sydney presets) to world coordinates. */
async function resolve(preset: ShotPreset): Promise<ResolvedPreset> {
  const usesGeo = (a: unknown): boolean => typeof a === 'object' && a !== null && 'lon' in a;
  let proj: Projection | null = null;
  const au = PLACES.find((p) => p.id === 'au')!;
  if (usesGeo(preset.boat.at) || (preset.camera.kind === 'fixed' && (usesGeo(preset.camera.position) || usesGeo(preset.camera.target)))) {
    proj = (await IslandData.load('au')).projection;
  }
  const w = (a: At | { x: number; z: number }): { x: number; y: number; z: number } => {
    if ('lon' in a) {
      const [x, z] = proj!.toGame(a.lon, a.lat);
      return { x: x + au.gamePos[0], y: a.y, z: z + au.gamePos[1] };
    }
    return { x: a.x, y: 'y' in a ? a.y : 0, z: a.z };
  };
  const boat = w(preset.boat.at);
  const camera: ResolvedPreset['camera'] =
    preset.camera.kind === 'fixed'
      ? { ...preset.camera, position: w(preset.camera.position), target: w(preset.camera.target) }
      : preset.camera;
  return { ...preset, boat: { x: boat.x, z: boat.z, headingDeg: preset.boat.headingDeg, sail: preset.boat.sail }, camera };
}

interface ResolvedPreset extends Omit<ShotPreset, 'boat' | 'camera'> {
  boat: { x: number; z: number; headingDeg: number; sail: number };
  camera: { kind: 'chase'; yaw: number; pitch: number; distance: number } | ({ kind: 'fixed' } & CameraPose);
}


declare global {
  interface Window {
    __shotReady?: { name: string; frameMs: number; drawCalls: number; triangles: number; quality: string; camera?: CameraPose };
  }
}

const nextFrame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));

export async function runPhotoMode(game: Game, name: string): Promise<void> {
  const named = SHOT_PRESETS.find((p) => p.name === name);
  const preset = named ? await resolve(named) : name.startsWith('topdown-') ? await topDownPreset(name) : null;
  if (!preset) throw new Error(`Unknown shot preset "${name}". Options: ${SHOT_PRESETS.map((p) => p.name).join(', ')}`);
  game.setHudVisible(preset.hud);
  game.boat.place(preset.boat.x, preset.boat.z, preset.boat.headingDeg * DEG);
  game.boat.state.sail = preset.boat.sail;
  game.scriptedInput = { steer: 0, sail: 0 };

  // Stream in nearby islands before simulating so collisions and seabed exist.
  if (preset.camera.kind === 'fixed') game.islands.update(0, 0, preset.camera.target.x, preset.camera.target.z);
  game.islands.update(0, 0, preset.boat.x, preset.boat.z);
  await game.islands.settled();
  game.fastForward(preset.simulate, { steer: 0, sail: 0 });

  if (preset.camera.kind === 'fixed') game.chase.override = preset.camera;
  else game.chase.setOrbit(preset.camera.yaw, preset.camera.pitch, preset.camera.distance);

  if (preset.noFog && game.scene.fog instanceof THREE.Fog) {
    game.scene.fog.near = 1e5;
    game.scene.fog.far = 2e5;
    // The ocean grid follows the boat and is sized for chase views; cover the whole frame.
    game.ocean.mesh.scale.setScalar(2.5);
    game.seabed.setSize(4000);
    game.lighting.setShadowMapSize(0);
    game.culler.factor = 100;
  }

  if (preset.chart) game.showChart(preset.chart.waypoint ?? null);

  // Let the camera settle and shaders compile, then measure.
  for (let i = 0; i < 40; i++) await nextFrame();
  const t0 = performance.now();
  const N = 30;
  for (let i = 0; i < N; i++) await nextFrame();
  const frameMs = (performance.now() - t0) / N;
  window.__shotReady = { name, frameMs, drawCalls: game.stats.drawCalls, triangles: game.stats.triangles, quality: game.quality.level.name, ...(preset.camera.kind === 'fixed' ? { camera: preset.camera } : {}) };
}
