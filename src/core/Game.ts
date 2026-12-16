/**
 * Composition root. Creates every system, wires them through the event bus and
 * runs the loop. Systems never import Game; Game is the only place that knows
 * about all of them, which keeps each system independently testable.
 */
import * as THREE from 'three';
import { Boat } from '../boat/Boat';
import { type BoatInput, pointOfSail, sailEfficiency, trueWindAngle } from '../boat/BoatPhysics';
import { BOAT_CAMERA, CAR_CAMERA, ChaseCamera } from '../camera/ChaseCamera';
import { Car } from '../car/Car';
import { type CarInput, type CarWorld, isLand } from '../car/CarPhysics';
import { BOAT, CAR, SIM, WORLD } from '../config';
import { PLACES, type Place, unverifiedFacts } from '../data/places';
import { Lighting } from '../render/Lighting';
import { PostFX } from '../render/PostFX';
import { DetailCuller } from '../render/DetailCuller';
import { globalUniforms } from '../style/materials';
import { kitUniforms, updateKits } from '../buildings/kitRuntime';
import { AFTERNOON, type TimeOfDay } from '../style/timeOfDay';
import { DebugPanel } from '../ui/DebugPanel';
import { Hud } from '../ui/Hud';
import { TitleScreen } from '../ui/TitleScreen';
import { Birds } from '../world/Birds';
import { IslandLoader } from '../world/IslandLoader';
import { Ocean } from '../world/Ocean';
import { type ChartData, loadChart } from '../world/worldData';
import { ChartGeo, type GeoMap, warpGeo } from '../world/chartGeo';
import { Warp } from '../geo/warp';
import { inflate } from '../world/placeData';
import { ShoreField, TimeLapse } from '../world/timeLapse';
import { type Backdrop, loadBackdrop } from '../world/Backdrop';
import { type Collider, resolveCircleAgainst } from '../world/colliders';
import { bearingDistance, Chart, type ChartFrame, ChartRenderer, Minimap } from '../ui/Chart';
import { settings } from './Settings';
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

/** Landfall: within this distance of a place's port anchor (metres). */
const ARRIVAL_RADIUS = 3000;
/** Going ashore: the car is put on land within this distance of the boat (metres). */
const ASHORE_RANGE = 150;
/** Back aboard: within this distance the car drives onto the boat; further, the boat comes to the nearest water. */
const BOARD_RANGE = 60;
const CALL_BOAT_RANGE = 200;

export type Vehicle = 'boat' | 'car';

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
  readonly timeOfDay: TimeOfDay = AFTERNOON;

  readonly sky: Sky;
  readonly lighting: Lighting;
  readonly seabed: SeabedMap;
  readonly ocean: Ocean;
  readonly wind = new Wind();
  readonly boat: Boat;
  /** The 4x4, parked out of sight until the player goes ashore. */
  readonly car = new Car();
  /** What the player controls. The other vehicle waits where it was left. */
  vehicle: Vehicle = 'boat';
  /** When set, replaces player driving input (photo mode). */
  scriptedDrive: CarInput | null = null;
  private hintTimer = 0;
  private hintCooldown = 0;
  /** What the 4x4 drives on: loaded terrain, roads and building footprints. */
  private readonly carWorld: CarWorld = {
    height: (x, z) => this.islands.groundAt(x, z),
    surface: (x, z) => (this.islands.onRoad(x, z) ? 1 : CAR.OFFROAD),
    obstacles: (x, z, r) => this.islands.obstaclesNear(x, z, r),
  };
  readonly birds = new Birds();
  readonly chase: ChaseCamera;
  private chartData: ChartData | null = null;
  readonly culler = new DetailCuller();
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
  private readonly fired = new Set<string>();
  /** Places seen (within sighting range); unsighted places show as "?" on the chart. */
  private readonly sighted = new Set<string>();
  /** Wake trail for the chart, flattened [x, z, …]. */
  private trail: number[] = [];
  private waypoint: { x: number; z: number } | null = null;
  /** World ↔ lon/lat: the runtime warp once loaded (exact 1:1 in port zones), an affine fit of the anchors before. */
  private chartGeo: GeoMap = new ChartGeo(PLACES.map((p) => ({ x: p.pos[0], z: p.pos[1], lon360: p.lon360, lat: p.lat })), 99000);
  warp: Warp | null = null;
  timeLapse: TimeLapse | null = null;
  /** Current time-lapse multiplier (game metres per metre sailed). */
  lapse = 1;
  private backdrop: Backdrop | null = null;
  private collidersFrom: readonly Collider[] | null = null;
  private allColliders: readonly Collider[] = [];
  /** Floating origin: the scene is rendered relative to this point (world metres). */
  readonly origin = { x: 0, z: 0 };
  private chart: Chart | null = null;
  private minimap: Minimap | null = null;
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
    this.seabed = new SeabedMap(WORLD.SEABED_SIZE, q.seabedResolution);
    this.ocean = new Ocean(q, this.timeOfDay, this.seabed, this.sky.sunDir);
    this.scene.add(this.ocean.mesh, this.birds.group);

    this.boat = new Boat();
    this.boat.addTo(this.scene);
    this.car.addTo(this.scene);

    this.chase = new ChaseCamera(this.renderer.domElement);
    this.post = new PostFX(this.renderer, this.scene, this.chase.camera, q);

    this.islands = new IslandLoader(this.scene, PLACES, {
      loadRadius: WORLD.ISLAND_LOAD_RADIUS,
      unloadRadius: WORLD.ISLAND_UNLOAD_RADIUS,
      heightAt: (x, z) => this.ocean.heightAt(x, z),
      radiusOf: (id) => this.chartData?.places[id]?.radius ?? 0,
      onChange: () => {
        this.seabed.invalidate();
        this.culler.collect(this.scene);
      },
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
    const [chart, warp, shore] = await Promise.all([
      loadChart().catch((e: unknown) => {
        console.warn('[world] chart index unavailable', e);
        return null;
      }),
      Warp.load().catch((e: unknown) => {
        console.warn('[world] warp unavailable', e);
        return null;
      }),
      ShoreField.load(inflate).catch((e: unknown) => {
        console.warn('[world] shore field unavailable: no time-lapse', e);
        return null;
      }),
    ]);
    this.chartData = chart;
    if (warp) {
      this.warp = warp;
      this.chartGeo = warpGeo(warp);
      if (shore) this.timeLapse = new TimeLapse(shore, PLACES, (id, lon, lat) => warp.byId.get(id)!.realToGame(lon, lat));
      // The east-coast backdrop is scenery: load it in the background.
      void loadBackdrop(inflate, (lon, lat) => warp.realToGame(lon, lat))
        .then((b) => {
          this.backdrop = b;
          this.scene.add(b.group);
          this.collidersFrom = null;
          this.culler.collect(this.scene);
        })
        .catch((e: unknown) => console.warn('[world] backdrop unavailable', e));
    }
    if (this.chartData) this.createChart(this.chartData);
    const island = await this.islands.ensure(start);
    const spawn = island?.spawn ?? { x: start.pos[0], z: start.pos[1], heading: Math.PI / 2 };
    this.boat.place(spawn.x, spawn.z, spawn.heading);
    this.recentre(spawn.x, spawn.z, true);
    this.reached.add(start.id);
    this.sighted.add(start.id);
    this.states.transition('SAILING');
    this.loop.start();
    if (this.opts.skipTitle) this.begin(false);
    else new TitleScreen(this.container, () => this.begin(true));
  }

  private begin(withHint: boolean): void {
    this.started = true;
    this.minimap?.setVisible(settings.get('minimap'));
    this.input.enabled = true;
    this.hud.setVisible(true);
    if (!withHint) return;
    const start = PLACES[0]!;
    this.hud.showToast(`<strong>${start.port}</strong> · ${start.name}<br><span>Hold <kbd>W</kbd> to raise the sail · <kbd>E</kbd> near the shore to drive</span>`, 7);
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
    this.culler.factor = level.detailDistance;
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
    this.sampleWind(s.x, s.z, s.heading);
    if (this.states.state !== 'SAILING') return;
    if (this.vehicle === 'car') {
      const drive = this.scriptedDrive ?? (this.started ? { steer: this.input.axis('steer'), throttle: this.input.axis('sail'), handbrake: this.input.isDown('handbrake') } : { steer: 0, throttle: 0 });
      const hit = this.car.fixedUpdate(dt, drive, this.carWorld);
      if (hit > 3) this.events.emit('boat:collided', { speed: hit });
      // The boat waits at anchor: sail furled, drifting to a stop.
      this.boat.fixedUpdate(dt, { steer: 0, sail: -1 }, this.windSample, this.colliders, 1);
      return;
    }
    const input = this.scriptedInput ?? (this.started ? { steer: this.input.axis('steer'), sail: this.input.axis('sail') } : { steer: 0, sail: 0 });
    this.lapse = this.timeLapse?.at(s.x, s.z) ?? 1;
    const impact = this.boat.fixedUpdate(dt, input, this.windSample, this.colliders, this.lapse);
    if (impact > 1.5) this.events.emit('boat:collided', { speed: impact });
  }

  /** The wind at the boat, or the steady calm breeze when the player turned the wind off. */
  private sampleWind(x: number, z: number, heading: number): void {
    if (settings.get('wind')) this.wind.sample(this.time, x, z, this.windSample);
    else Wind.calm(heading, this.windSample);
  }

  /** Run the simulation (and wake) forward without rendering: used by photo mode. */
  fastForward(seconds: number, input: BoatInput): void {
    const dt = SIM.STEP_SECONDS;
    const heightAt = (x: number, z: number): number => this.ocean.heightAt(x, z, this.time);
    for (let t = 0; t < seconds; t += dt) {
      this.time += dt;
      const s = this.boat.state;
      this.sampleWind(s.x, s.z, s.heading);
      this.lapse = this.timeLapse?.at(s.x, s.z) ?? 1;
      this.boat.fixedUpdate(dt, input, this.windSample, this.colliders, this.lapse);
      this.recentre(s.x, s.z);
      this.ocean.update(this.time, s.x, s.z, this.origin.x, this.origin.z);
      this.boat.render(1, dt, this.windSample, heightAt);
      this.recordTrail(s.x, s.z);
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
    if (this.started && this.input.pressed('interact')) this.switchVehicle();

    globalUniforms.uTime.value = this.time;
    globalUniforms.uWind.value.set(this.windSample.dirX, this.windSample.dirZ);
    // Wind off: trees, grass and flags stand almost still.
    globalUniforms.uWindStrength.value = settings.get('wind') ? this.windSample.strength : 0.08;

    const heightAt = (x: number, z: number): number => this.ocean.heightAt(x, z, this.time);
    const driving = this.vehicle === 'car';
    const pos = driving ? this.car.renderPosition : this.boat.renderPosition;

    let sheltered = 0;
    for (const r of this.islands.sheltered) {
      const d = Math.hypot(r.x - pos.x, r.z - pos.z);
      sheltered = Math.max(sheltered, 1 - Math.min(1, Math.max(0, (d - r.radius * 0.6) / (r.radius * 0.4))));
    }
    this.swell = damp(this.swell, 1 - sheltered * (1 - WORLD.SHELTERED_SWELL), 0.8, dt);
    this.ocean.setSwell(this.swell);
    if (this.started) {
      for (const t of this.islands.triggers) {
        if (this.fired.has(t.id) || Math.hypot(t.x - pos.x, t.z - pos.z) > t.radius) continue;
        this.fired.add(t.id);
        this.events.emit('trigger:entered', { id: t.id });
        if (t.message) this.hud.showToast(t.message, 7);
      }
    }
    this.recentre(pos.x, pos.z);
    this.ocean.update(this.time, pos.x, pos.z, this.origin.x, this.origin.z);

    this.boat.render(alpha, dt, this.windSample, heightAt);
    if (driving) {
      const ground = (x: number, z: number): number => this.islands.groundAt(x, z) ?? 0;
      this.car.render(alpha, dt, ground);
      // Keep the camera above both the water and the ground.
      const floor = (x: number, z: number): number => Math.max(heightAt(x, z), this.islands.groundAt(x, z) ?? -1e9);
      this.chase.update(dt, pos, this.car.renderHeading, this.car.state.vx, this.car.state.vz, this.car.roll * 0.5, floor);
    } else {
      this.chase.update(dt, pos, this.boat.renderHeading, this.boat.state.vx, this.boat.state.vz, this.boat.roll, heightAt);
    }
    const cam = this.chase.camera;
    this.sky.update(cam, dt, this.windSample.dirX, this.windSample.dirZ, this.windSample.strength);
    this.islands.update(dt, this.time, pos.x, pos.z);
    // Building kits pick their level of detail from the camera (world frame, before the origin shift).
    kitUniforms.sunDir.value.copy(this.sky.sunDir);
    updateKits(cam);
    this.birds.update(dt, pos.x, pos.z, this.islands.loadedCentres());
    this.trackPlaces(pos.x, pos.z);

    // Shadows and seabed follow what the camera is looking at.
    const focus = this.chase.override ? new THREE.Vector3(this.chase.override.target.x, 0, this.chase.override.target.z) : pos;
    this.lighting.follow(focus);
    this.culler.update(dt, this.chase.camera.position);
    // Floating origin: render everything relative to `origin` so float32 GPU maths
    // stays precise hundreds of kilometres from (0, 0). The simulation stays in world metres.
    const { x: ox, z: oz } = this.origin;
    this.scene.position.set(-ox, 0, -oz);
    cam.position.x -= ox;
    cam.position.z -= oz;
    cam.updateMatrixWorld();
    if (this.seabed.update(this.renderer, this.scene, focus.x, focus.z, ox, oz)) this.ocean.syncSeabed(ox, oz);
    this.post.render(dt);
    cam.position.x += ox;
    cam.position.z += oz;
    cam.updateMatrixWorld();
    this.scene.position.set(0, 0, 0);

    const info = this.renderer.info.render;
    this.stats.frameMs += (dt * 1000 - this.stats.frameMs) * 0.05;
    this.stats.drawCalls = info.calls;
    this.stats.triangles = info.triangles;

    if (this.started) {
      this.recordTrail(pos.x, pos.z);
      this.updateHud(dt);
      this.updateShoreHint(dt);
      if (this.chart) {
        if (this.input.pressed('map')) this.chart.toggle();
        const frame = this.chart.isOpen || this.minimap ? this.chartFrame() : null;
        if (frame) {
          this.chart.render(frame);
          this.minimap?.update(dt, frame);
        }
      }
    }
    this.updateDebug(dt);
    this.input.endFrame();
  }

  // --- Boat ↔ 4x4 ----------------------------------------------------------

  /** E: go ashore in the 4x4, or back aboard (the boat comes to the nearest water if it is far). */
  switchVehicle(): void {
    if (this.vehicle === 'boat') {
      const s = this.boat.state;
      const spot = this.findLanding(s.x, s.z, ASHORE_RANGE);
      if (!spot) {
        this.hud.showToast('Sail closer to the shore to go ashore', 3);
        return;
      }
      this.driveAt(spot.x, spot.z, spot.heading);
      this.hud.showToast('<strong>Ashore</strong><br><span><kbd>W</kbd>/<kbd>S</kbd> drive · <kbd>A</kbd>/<kbd>D</kbd> steer · <kbd>Space</kbd> handbrake · <kbd>E</kbd> back to the boat</span>', 6);
      return;
    }
    const c = this.car.state;
    const b = this.boat.state;
    if (Math.hypot(b.x - c.x, b.z - c.z) > BOARD_RANGE) {
      const spot = this.findMooring(c.x, c.z, CALL_BOAT_RANGE);
      if (!spot) {
        this.hud.showToast("Drive to the water's edge to call the boat", 3);
        return;
      }
      this.boat.place(spot.x, spot.z, spot.heading);
    }
    this.board();
  }

  /** Photo mode and tests: park the 4x4 at the nearest free spot to x/z and drive it. False if none. */
  parkCar(x: number, z: number, heading: number): boolean {
    const spot = this.findLanding(x, z, 150);
    if (!spot) return false;
    this.driveAt(spot.x, spot.z, heading);
    this.chase.snap();
    return true;
  }

  /** Put the player in the 4x4 at x/z (world metres). */
  driveAt(x: number, z: number, heading: number): void {
    this.car.place(x, z, heading);
    this.car.model.visible = true;
    this.vehicle = 'car';
    this.boat.state.sail = 0;
    this.chase.setProfile(CAR_CAMERA, heading);
    this.hintCooldown = 30;
  }

  private board(): void {
    this.car.model.visible = false;
    this.vehicle = 'boat';
    this.chase.setProfile(BOAT_CAMERA, this.boat.state.heading);
    this.hud.showToast('Back aboard · <kbd>W</kbd> to raise the sail', 3);
    this.hintCooldown = 30;
  }

  /** Is x/z a place the car can stand: dry, fairly level, clear of buildings and of the water's edge? */
  private canPark(x: number, z: number): boolean {
    const h = this.islands.groundAt(x, z);
    if (h === undefined || h < CAR.SHORE + 0.3) return false;
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]] as const) {
      const n = this.islands.groundAt(x + dx, z + dz);
      if (n === undefined || !isLand(this.carWorld, x + dx, z + dz) || Math.abs(n - h) > 1.6) return false;
    }
    for (const c of this.islands.obstaclesNear(x, z, CAR.RADIUS + 1)) if (resolveCircleAgainst(c, x, z, CAR.RADIUS + 0.5)) return false;
    return true;
  }

  /** Nearest parking spot on land around x/z, preferring a road a little further over open ground. */
  private findLanding(x: number, z: number, range: number): { x: number; z: number; heading: number } | null {
    let first: { x: number; z: number; r: number; heading: number } | null = null;
    for (let r = 4; r <= range; r += 4) {
      if (first && r > first.r + 40) break;
      const n = Math.max(12, Math.round(r / 3));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.sin(a) * r;
        const pz = z - Math.cos(a) * r;
        if (!this.canPark(px, pz)) continue;
        // Along the road (either way) or facing inland, whichever has open ground ahead.
        const away = Math.atan2(px - x, -(pz - z));
        const road = this.islands.roadDirection(px, pz);
        const options = road === null ? [away, away + Math.PI / 2, away - Math.PI / 2] : [road, road + Math.PI];
        if (road !== null && Math.cos(road - away) < 0) options.reverse();
        const heading = options.find((h) => this.clearAhead(px, pz, h, 14));
        if (heading === undefined) continue;
        if (road !== null) return { x: px, z: pz, heading };
        first ??= { x: px, z: pz, r, heading };
      }
    }
    return first;
  }

  /** Can the car drive `dist` metres straight ahead from x/z without hitting water or a building? */
  private clearAhead(x: number, z: number, heading: number, dist: number): boolean {
    const fx = Math.sin(heading);
    const fz = -Math.cos(heading);
    for (let d = 2; d <= dist; d += 2) {
      const px = x + fx * d;
      const pz = z + fz * d;
      if (!isLand(this.carWorld, px, pz)) return false;
      for (const c of this.islands.obstaclesNear(px, pz, CAR.RADIUS + 1)) if (resolveCircleAgainst(c, px, pz, CAR.RADIUS)) return false;
    }
    return true;
  }

  /** Nearest open water around x/z deep enough for the boat and clear of the coast. */
  private findMooring(x: number, z: number, range: number): { x: number; z: number; heading: number } | null {
    for (let r = 8; r <= range; r += 6) {
      const n = Math.max(12, Math.round(r / 3));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.sin(a) * r;
        const pz = z - Math.cos(a) * r;
        const h = this.islands.groundAt(px, pz);
        if (h !== undefined && h > -1.5) continue;
        if (this.colliders.some((c) => resolveCircleAgainst(c, px, pz, BOAT.RADIUS + 2))) continue;
        // Bow out to sea.
        return { x: px, z: pz, heading: Math.atan2(px - x, -(pz - z)) };
      }
    }
    return null;
  }

  /** A gentle prompt when going ashore or back aboard is possible. */
  private updateShoreHint(dt: number): void {
    this.hintCooldown -= dt;
    this.hintTimer -= dt;
    if (this.hintTimer > 0 || this.hintCooldown > 0) return;
    this.hintTimer = 0.6;
    if (this.vehicle === 'boat') {
      const s = this.boat.state;
      if (Math.hypot(s.vx, s.vz) < 6 && this.findLanding(s.x, s.z, 50)) {
        this.hud.showToast('Press <kbd>E</kbd> to go ashore in the 4x4', 4);
        this.hintCooldown = 45;
      }
    } else {
      const c = this.car.state;
      const b = this.boat.state;
      if (Math.hypot(b.x - c.x, b.z - c.z) < BOARD_RANGE && this.car.speed < 3) {
        this.hud.showToast('Press <kbd>E</kbd> to board the boat', 4);
        this.hintCooldown = 45;
      }
    }
  }

  /** Move the render origin when the boat is far from it (snapped, so it changes rarely). */
  private recentre(x: number, z: number, force = false): void {
    if (!force && Math.hypot(x - this.origin.x, z - this.origin.z) < WORLD.ORIGIN_RECENTRE) return;
    this.origin.x = Math.round(x / WORLD.ORIGIN_SNAP) * WORLD.ORIGIN_SNAP;
    this.origin.z = Math.round(z / WORLD.ORIGIN_SNAP) * WORLD.ORIGIN_SNAP;
  }

  /** Island colliders plus the backdrop coast (cached until the loaded set changes). */
  private get colliders(): readonly Collider[] {
    const islands = this.islands.colliders;
    if (this.collidersFrom !== islands) {
      this.collidersFrom = islands;
      this.allColliders = this.backdrop ? [...islands, ...this.backdrop.colliders] : islands;
    }
    return this.allColliders;
  }

  private createChart(data: ChartData): void {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of PLACES) {
      const r = data.places[p.id]?.radius ?? 100;
      x0 = Math.min(x0, p.pos[0] - r);
      x1 = Math.max(x1, p.pos[0] + r);
      z0 = Math.min(z0, p.pos[1] - r);
      z1 = Math.max(z1, p.pos[1] + r);
    }
    const renderer = new ChartRenderer(data, PLACES, this.chartGeo);
    this.chart = new Chart(this.ui, renderer, this.chartGeo, { x0, z0, x1, z1 }, (w) => {
      this.waypoint = w;
    });
    this.minimap = new Minimap(this.ui, renderer);
    this.minimap.setVisible(settings.get('minimap') && this.started);
    settings.onChange((prefs) => this.minimap?.setVisible(prefs.minimap && this.started));
    window.addEventListener('keydown', this.onChartKey);
  }

  private readonly onChartKey = (e: KeyboardEvent): void => {
    if (e.code === 'Escape' && this.chart?.isOpen) this.chart.close();
  };

  /** Dev/photo-mode hook: open the chart, optionally with a waypoint. */
  showChart(waypoint: { x: number; z: number } | null = null): void {
    this.waypoint = waypoint;
    if (this.chart && !this.chart.isOpen) this.chart.toggle();
  }

  private chartFrame(): ChartFrame {
    const s = this.vehicle === 'car' ? this.car.state : this.boat.state;
    return {
      boat: { x: s.x, z: s.z, heading: s.heading },
      wind: { from: this.windSample.from, strength: this.windSample.strength },
      trail: this.trail,
      sighted: this.sighted,
      stamped: this.reached,
      waypoint: this.waypoint,
    };
  }

  /** Record the wake trail: a point every few units, thinned by half when long. */
  private recordTrail(x: number, z: number): void {
    const n = this.trail.length;
    if (n >= 2 && Math.hypot(x - this.trail[n - 2]!, z - this.trail[n - 1]!) < 40) return;
    this.trail.push(x, z);
    if (this.trail.length > 16000) this.trail = this.trail.filter((_, i) => i % 4 < 2);
  }

  private trackPlaces(x: number, z: number): void {
    for (const p of PLACES) {
      if (this.sighted.has(p.id)) continue;
      const r = this.chartData?.places[p.id]?.radius ?? 60;
      if (Math.hypot(p.pos[0] - x, p.pos[1] - z) - r < WORLD.SIGHTING_RANGE) this.sighted.add(p.id);
    }
    if (this.waypoint && Math.hypot(this.waypoint.x - x, this.waypoint.z - z) < 400) {
      this.waypoint = null;
      this.hud.showToast('Waypoint reached', 3);
    }
    let nearest: Place | null = null;
    let nearestD = Infinity;
    for (const p of PLACES) {
      const d = Math.hypot(p.pos[0] - x, p.pos[1] - z);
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
    const s = this.vehicle === 'car' ? this.car.state : this.boat.state;
    const twa = trueWindAngle(s.heading, this.windSample.from);
    const next = this.nextPlace();
    let nextInfo = null;
    if (this.waypoint) {
      const bd = bearingDistance(this.chartGeo, s.x, s.z, this.waypoint.x, this.waypoint.z);
      nextInfo = { name: 'Waypoint', bearing: bd.bearing, distanceNm: bd.nm };
    } else if (next) {
      const bd = bearingDistance(this.chartGeo, s.x, s.z, next.pos[0], next.pos[1]);
      nextInfo = { name: next.name, bearing: bd.bearing, distanceNm: bd.nm };
    }
    this.hud.update(dt, {
      heading: s.heading,
      speedKnots: this.boat.speed * BOAT.KNOTS_PER_UNIT,
      sail: this.boat.state.sail,
      windFrom: this.windSample.from,
      windStrength: this.windSample.strength,
      pointOfSail: pointOfSail(twa),
      efficiency: sailEfficiency(twa),
      next: nextInfo,
      timeLapse: this.vehicle === 'car' ? 1 : this.lapse,
      ...(this.vehicle === 'car'
        ? { drive: { kmh: Math.abs(this.car.forwardSpeed) * CAR.KMH_PER_UNIT, onRoad: this.islands.onRoad(s.x, s.z), reverse: this.car.forwardSpeed < -0.3 } }
        : {}),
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
        ['state', `${this.states.state ?? '-'} · ${this.vehicle}`],
        ['pos', `${s.x.toFixed(0)}, ${s.z.toFixed(0)}`],
        ['heading', deg(s.heading)],
        ['speed', `${this.boat.speed.toFixed(2)} m/s × ${this.lapse.toFixed(1)}`],
        ['origin', `${this.origin.x}, ${this.origin.z}`],
        ['wind from', `${deg(this.windSample.from)} × ${this.windSample.strength.toFixed(2)}`],
        ['twa', deg(trueWindAngle(s.heading, this.windSample.from))],
        ['swell', this.swell.toFixed(2)],
        ['islands', this.islands.loadedIds().join(', ') || '-'],
      ],
    });
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onChartKey);
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.chase.dispose();
    this.islands.dispose();
    this.backdrop?.dispose();
    this.boat.dispose();
    this.car.dispose();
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
