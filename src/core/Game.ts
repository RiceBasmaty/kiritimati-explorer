/**
 * Composition root. Creates every system, wires them through the event bus and
 * runs the loop. Systems never import Game; Game is the only place that knows
 * about all of them, which keeps each system independently testable.
 */
import * as THREE from 'three';
import { Boat } from '../boat/Boat';
import { type BoatInput, pointOfSail, sailEfficiency, trueWindAngle } from '../boat/BoatPhysics';
import { ChaseCamera } from '../camera/ChaseCamera';
import { BOAT, SIM, WORLD } from '../config';
import { PLACES, type Place, unverifiedFacts } from '../data/places';
import { Lighting } from '../render/Lighting';
import { PostFX } from '../render/PostFX';
import { globalUniforms } from '../style/materials';
import { GOLDEN_HOUR, type TimeOfDay } from '../style/timeOfDay';
import { DebugPanel } from '../ui/DebugPanel';
import { Hud } from '../ui/Hud';
import { TitleScreen } from '../ui/TitleScreen';
import { Birds } from '../world/Birds';
import { distanceKm, kmToNauticalMiles, vectorToHeading } from '../world/geo';
import { IslandLoader } from '../world/IslandLoader';
import { Ocean } from '../world/Ocean';
import { SeabedMap } from '../world/SeabedMap';
import { Sky } from '../world/Sky';
import { Wind, type WindSample } from '../world/Wind';
import { EventBus } from './EventBus';
import type { GameEvents } from './events';
import { Input, KeyboardSource } from './Input';
import { Loop } from './Loop';
import { damp } from './math';
import { AdaptiveQuality, type QualityLevel } from './Quality';
import { StateMachine } from './StateMachine';

const ARRIVAL_RADIUS = 70;

export interface GameOptions {
  debug?: boolean;
  /** Skip the title card (photo mode, tests). */
  skipTitle?: boolean;
  /** Force a quality level by name. */
  quality?: QualityLevel['name'];
}

export interface FrameStats {
  frameMs: number;
  drawCalls: number;
  triangles: number;
}

export class Game {
  readonly events: EventBus<GameEvents>;
  readonly input = new Input();
  readonly states: StateMachine;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly quality: AdaptiveQuality;
  readonly timeOfDay: TimeOfDay = GOLDEN_HOUR;

  readonly sky: Sky;
  readonly lighting: Lighting;
  readonly seabed: SeabedMap;
  readonly ocean: Ocean;
  readonly wind = new Wind();
  readonly boat: Boat;
  readonly birds = new Birds();
  readonly chase: ChaseCamera;
  readonly islands: IslandLoader;
  readonly post: PostFX;

  private readonly ui: HTMLElement;
  private readonly hud: Hud;
  private readonly debug: DebugPanel;
  private readonly loop: Loop;

  private time = 0;
  private started = false;
  private swell = 1;
  /** When set, replaces player input (photo mode, demos). */
  scriptedInput: BoatInput | null = null;
  readonly stats: FrameStats = { frameMs: 16.7, drawCalls: 0, triangles: 0 };
  private readonly windSample: WindSample = { from: 0, strength: 1, dirX: 0, dirZ: 0 };
  private readonly reached = new Set<string>();
  private near: string | null = null;

  constructor(private readonly container: HTMLElement, private readonly opts: GameOptions = {}) {
    this.events = new EventBus<GameEvents>({ debug: !!opts.debug && import.meta.env.DEV });
    this.states = new StateMachine((from, to) => this.events.emit('state:changed', { from, to }));

    const forced = opts.quality ? ['low', 'medium', 'high'].indexOf(opts.quality) : -1;
    const startIndex = forced >= 0 ? forced : window.devicePixelRatio > 1.5 || window.innerWidth > 1600 ? 2 : 1;
    this.quality = new AdaptiveQuality(startIndex);
    if (forced >= 0) this.quality.locked = true;
    const q = this.quality.level;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.maxPixelRatio));
    // Tone mapping and grading happen in post (PostFX); render linear HDR here.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.classList.add('game-canvas');
    container.appendChild(this.renderer.domElement);

    this.sky = new Sky(this.scene, this.timeOfDay);
    this.lighting = new Lighting(this.scene, this.timeOfDay);
    this.seabed = new SeabedMap(WORLD.OCEAN_SIZE, q.seabedResolution);
    this.ocean = new Ocean(q, this.timeOfDay, this.seabed, this.sky.sunDir);
    this.scene.add(this.ocean.mesh, this.birds.group);

    this.boat = new Boat();
    this.boat.addTo(this.scene);

    this.chase = new ChaseCamera(this.renderer.domElement);
    this.post = new PostFX(this.renderer, this.scene, this.chase.camera, q);

    this.islands = new IslandLoader(this.scene, PLACES, {
      loadRadius: WORLD.ISLAND_LOAD_RADIUS,
      unloadRadius: WORLD.ISLAND_UNLOAD_RADIUS,
      heightAt: (x, z) => this.ocean.heightAt(x, z),
      onChange: () => this.seabed.invalidate(),
    });

    const ui = (this.ui = document.createElement('div'));
    ui.className = 'ui-root';
    container.appendChild(ui);
    this.hud = new Hud(ui);
    this.hud.setVisible(false);
    this.debug = new DebugPanel(ui, (i) => this.setQuality(i), !!opts.debug);

    this.input.addSource(new KeyboardSource());
    this.input.enabled = false;

    this.loop = new Loop({ fixedUpdate: (dt) => this.fixedUpdate(dt), render: (a, dt) => this.render(a, dt) }, SIM.STEP_SECONDS);
    this.states.register('SAILING', {});
    window.addEventListener('resize', this.onResize);
    this.applyQuality(q, 'manual', false);

    if (import.meta.env.DEV) {
      const pending = unverifiedFacts();
      if (pending.length) console.info(`[content] ${pending.length} fact(s) marked // VERIFY`, pending);
    }
  }

  async init(): Promise<void> {
    const start = PLACES[0]!;
    const island = await this.islands.ensure(start);
    const spawn = island?.spawn ?? { x: start.gamePos[0], z: start.gamePos[1], heading: Math.PI / 2 };
    this.boat.place(spawn.x, spawn.z, spawn.heading);
    this.reached.add(start.id);
    this.states.transition('SAILING');
    this.loop.start();
    if (this.opts.skipTitle) this.begin(false);
    else new TitleScreen(this.container, () => this.begin(true));
  }

  private begin(withHint: boolean): void {
    this.started = true;
    this.input.enabled = true;
    this.hud.setVisible(true);
    if (!withHint) return;
    const start = PLACES[0]!;
    this.hud.showToast(`<strong>${start.port}</strong> · ${start.name}<br><span>Hold <kbd>W</kbd> to raise the sail</span>`, 6);
  }

  setHudVisible(v: boolean): void {
    this.hud.setVisible(v);
  }

  private setQuality(index: number | 'auto'): void {
    if (index === 'auto') {
      this.quality.locked = false;
      return;
    }
    this.quality.locked = true;
    this.applyQuality(this.quality.set(index), 'manual');
  }

  private applyQuality(level: QualityLevel, reason: 'auto' | 'manual', emit = true): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, level.maxPixelRatio));
    this.ocean.setQuality(level);
    this.lighting.setShadowMapSize(level.shadowMapSize, level.shadowMapSize >= 2048 ? 85 : 65);
    this.sky.setCloudLayers(level.cloudLayers);
    this.seabed.setResolution(level.seabedResolution);
    this.post.setQuality(level);
    this.onResize();
    if (emit) this.events.emit('quality:changed', { level, reason });
  }

  private readonly onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    this.chase.setAspect(w / h);
  };

  // --- Simulation (fixed step) ---------------------------------------------

  private fixedUpdate(dt: number): void {
    this.time += dt;
    const s = this.boat.state;
    this.wind.sample(this.time, s.x, s.z, this.windSample);
    if (this.states.state !== 'SAILING') return;
    const input = this.scriptedInput ?? (this.started ? { steer: this.input.axis('steer'), sail: this.input.axis('sail') } : { steer: 0, sail: 0 });
    const impact = this.boat.fixedUpdate(dt, input, this.windSample, this.islands.colliders);
    if (impact > 1.5) this.events.emit('boat:collided', { speed: impact });
  }

  /** Run the simulation (and wake) forward without rendering: used by photo mode. */
  fastForward(seconds: number, input: BoatInput): void {
    const dt = SIM.STEP_SECONDS;
    const heightAt = (x: number, z: number): number => this.ocean.heightAt(x, z, this.time);
    for (let t = 0; t < seconds; t += dt) {
      this.time += dt;
      const s = this.boat.state;
      this.wind.sample(this.time, s.x, s.z, this.windSample);
      this.boat.fixedUpdate(dt, input, this.windSample, this.islands.colliders);
      this.ocean.update(this.time, s.x, s.z);
      this.boat.render(1, dt, this.windSample, heightAt);
    }
  }

  // --- Rendering (per frame) -----------------------------------------------

  private render(alpha: number, dt: number): void {
    this.renderer.info.reset();
    const changed = this.quality.sample(dt);
    if (changed) this.applyQuality(changed, 'auto');

    if (this.input.pressed('debug')) this.debug.toggle();
    if (this.input.pressed('zoomIn')) this.chase.zoom(-1);
    if (this.input.pressed('zoomOut')) this.chase.zoom(1);

    globalUniforms.uTime.value = this.time;
    globalUniforms.uWind.value.set(this.windSample.dirX, this.windSample.dirZ);
    globalUniforms.uWindStrength.value = this.windSample.strength;

    const heightAt = (x: number, z: number): number => this.ocean.heightAt(x, z, this.time);
    const pos = this.boat.renderPosition;

    let sheltered = 0;
    for (const r of this.islands.sheltered) {
      const d = Math.hypot(r.x - pos.x, r.z - pos.z);
      sheltered = Math.max(sheltered, 1 - Math.min(1, Math.max(0, (d - r.radius * 0.6) / (r.radius * 0.4))));
    }
    this.swell = damp(this.swell, 1 - sheltered * (1 - WORLD.SHELTERED_SWELL), 0.8, dt);
    this.ocean.setSwell(this.swell);
    this.ocean.update(this.time, pos.x, pos.z);

    this.boat.render(alpha, dt, this.windSample, heightAt);
    this.chase.update(dt, pos, this.boat.renderHeading, this.boat.state.vx, this.boat.state.vz, this.boat.roll, heightAt);
    const cam = this.chase.camera;
    this.sky.update(cam, dt, this.windSample.dirX, this.windSample.dirZ, this.windSample.strength);
    this.islands.update(dt, this.time, pos.x, pos.z);
    this.birds.update(dt, pos.x, pos.z, this.islands.loadedCentres());
    this.trackPlaces(pos.x, pos.z);

    // Shadows and seabed follow what the camera is looking at.
    const focus = this.chase.override ? new THREE.Vector3(this.chase.override.target.x, 0, this.chase.override.target.z) : pos;
    this.lighting.follow(focus);
    this.seabed.update(this.renderer, this.scene, focus.x, focus.z);
    this.post.render(dt);

    const info = this.renderer.info.render;
    this.stats.frameMs += (dt * 1000 - this.stats.frameMs) * 0.05;
    this.stats.drawCalls = info.calls;
    this.stats.triangles = info.triangles;

    if (this.started) this.updateHud(dt);
    this.updateDebug(dt);
    this.input.endFrame();
  }

  private trackPlaces(x: number, z: number): void {
    let nearest: Place | null = null;
    let nearestD = Infinity;
    for (const p of PLACES) {
      const d = Math.hypot(p.gamePos[0] - x, p.gamePos[1] - z);
      if (d < nearestD) {
        nearestD = d;
        nearest = p;
      }
    }
    const inside = nearest && nearestD < ARRIVAL_RADIUS ? nearest : null;
    if (inside && this.near !== inside.id) {
      this.near = inside.id;
      this.events.emit('place:near', { placeId: inside.id, distance: nearestD });
      if (!this.reached.has(inside.id)) {
        this.reached.add(inside.id);
        this.hud.showToast(`Landfall · <strong>${inside.port}</strong>, ${inside.name}<br><span>Docking arrives in Phase 2</span>`, 5);
      }
    } else if (!inside && this.near) {
      this.events.emit('place:left', { placeId: this.near });
      this.near = null;
    }
  }

  private nextPlace(): Place | null {
    return PLACES.find((p) => !this.reached.has(p.id)) ?? null;
  }

  private updateHud(dt: number): void {
    const s = this.boat.state;
    const twa = trueWindAngle(s.heading, this.windSample.from);
    const next = this.nextPlace();
    let nextInfo = null;
    if (next) {
      const dx = next.gamePos[0] - s.x;
      const dz = next.gamePos[1] - s.z;
      const dGame = Math.hypot(dx, dz);
      const idx = PLACES.indexOf(next);
      const prev = PLACES[Math.max(0, idx - 1)]!;
      const legGame = Math.hypot(next.gamePos[0] - prev.gamePos[0], next.gamePos[1] - prev.gamePos[1]) || 1;
      const legKm = distanceKm(prev, next);
      const bearing = ((vectorToHeading(dx, dz) * 180) / Math.PI + 360) % 360;
      nextInfo = { name: next.name, bearing, distanceNm: kmToNauticalMiles(legKm * Math.min(1.5, dGame / legGame)) };
    }
    this.hud.update(dt, {
      heading: s.heading,
      speedKnots: this.boat.speed * BOAT.KNOTS_PER_UNIT,
      sail: s.sail,
      windFrom: this.windSample.from,
      windStrength: this.windSample.strength,
      pointOfSail: pointOfSail(twa),
      efficiency: sailEfficiency(twa),
      next: nextInfo,
    });
  }

  private frameAvg = 1 / 60;
  private updateDebug(dt: number): void {
    if (!this.debug.visible) return;
    this.frameAvg += (dt - this.frameAvg) * 0.05;
    const s = this.boat.state;
    const deg = (r: number): string => `${((r * 180) / Math.PI).toFixed(0)}°`;
    this.debug.update(dt, {
      fps: 1 / this.frameAvg,
      frameMs: this.quality.averageFrameMs,
      quality: this.quality.level.name,
      auto: !this.quality.locked,
      pixelRatio: this.renderer.getPixelRatio(),
      drawCalls: this.stats.drawCalls,
      triangles: this.stats.triangles,
      lines: [
        ['state', this.states.state ?? '-'],
        ['pos', `${s.x.toFixed(0)}, ${s.z.toFixed(0)}`],
        ['heading', deg(s.heading)],
        ['speed', `${this.boat.speed.toFixed(2)} u/s`],
        ['wind from', `${deg(this.windSample.from)} × ${this.windSample.strength.toFixed(2)}`],
        ['twa', deg(trueWindAngle(s.heading, this.windSample.from))],
        ['swell', this.swell.toFixed(2)],
        ['islands', this.islands.loadedIds().join(', ') || '-'],
      ],
    });
  }

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.chase.dispose();
    this.islands.dispose();
    this.boat.dispose();
    this.birds.dispose();
    this.ocean.dispose();
    this.seabed.dispose();
    this.sky.dispose();
    this.post.dispose();
    this.events.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.ui.remove();
  }
}
