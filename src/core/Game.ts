/**
 * Composition root. Creates every system, wires them through the event bus and
 * runs the loop. Systems never import Game; Game is the only place that knows
 * about all of them, which keeps each system independently testable.
 */
import * as THREE from 'three';
import '../render/haze';
import { Boat } from '../boat/Boat';
import { type BoatInput, pointOfSail, sailEfficiency, trueWindAngle } from '../boat/BoatPhysics';
import { BOAT_CAMERA, CAR_CAMERA, ChaseCamera, FOOT_CAMERA } from '../camera/ChaseCamera';
import { type CarInput, type CarWorld, isLand } from '../car/CarPhysics';
import { DriveFX } from '../fx/DriveFX';
import { Walker } from '../player/Walker';
import type { WalkerWorld } from '../player/WalkerPhysics';
import { Vehicle } from '../vehicles/Vehicle';
import { harbourFleet, VEHICLES, type VehicleId } from '../vehicles/registry';
import { BOAT, CAR, SIM, WORLD } from '../config';
import { Lighting } from '../render/Lighting';
import { PostFX } from '../render/PostFX';
import { DetailCuller } from '../render/DetailCuller';
import { globalUniforms } from '../style/materials';
import { AFTERNOON, type TimeOfDay } from '../style/timeOfDay';
import { DebugPanel } from '../ui/DebugPanel';
import { Hud, type HudData } from '../ui/Hud';
import { Chart } from '../ui/Chart';
import { TitleScreen } from '../ui/TitleScreen';
import { Birds } from '../world/Birds';
import { Ocean } from '../world/Ocean';
import { circleCollider, type Collider, resolveCircleAgainst } from '../world/colliders';
import { EmptyWorld, type WorldView } from '../world/WorldView';
import { OpenWorld } from '../world/OpenWorld';
import { formatLatLon } from '../world/coords';
import { unverifiedFacts } from '../data/places';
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

/** Stepping ashore: dry ground within this distance of the boat (metres). */
const ASHORE_RANGE = 40;
/** Back aboard from within this distance of the hull; further, the boat comes to the nearest water. */
const BOARD_RANGE = 14;
const CALL_BOAT_RANGE = 200;
/** Parked vehicles are drawn within this distance of the player (m, × quality detail). */
const VEHICLE_DRAW = 450;

/** What the player is doing: sailing, on foot, or driving a vehicle. */
export type Mode = 'boat' | 'foot' | 'drive';

export interface GameOptions {
  debug?: boolean;
  /** Skip the title card (photo mode, tests). */
  skipTitle?: boolean;
  /** Force a quality level by name. */
  quality?: QualityLevel['name'];
  /** Tone mapping for the colour comparison: ACES filmic (default) or neutral. */
  tonemap?: 'aces' | 'neutral';
  /** Time of day to start in (dev: `?tod=golden-hour`). */
  timeOfDay?: TimeOfDay;
  /** Start off this place (world.json id), e.g. ?at=norfolk. Default: the voyage start at Sydney. */
  at?: string;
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
  readonly timeOfDay: TimeOfDay;

  readonly sky: Sky;
  readonly lighting: Lighting;
  readonly seabed: SeabedMap;
  readonly ocean: Ocean;
  readonly wind = new Wind();
  readonly boat: Boat;
  /** The player on foot (hidden while sailing or driving). */
  readonly walker = new Walker();
  /** Vehicles in the world: parked at harbours, or where the player left them. */
  readonly vehicles: Vehicle[] = [];
  /** The vehicle being driven. */
  driving: Vehicle | null = null;
  /** What the player controls. The boat and vehicles wait where they were left. */
  mode: Mode = 'boat';
  /** Dust, spray, splashes and tyre tracks. */
  readonly fx = new DriveFX();
  /** Places whose harbour vehicles are out. */
  private readonly harbours = new Set<string>();
  /** When set, replaces player driving input (photo mode). */
  scriptedDrive: CarInput | null = null;
  private hintTimer = 0;
  private hintCooldown = 0;
  /** What the 4x4 drives on: loaded terrain, roads and building footprints. */
  private readonly carWorld: CarWorld = {
    height: (x, z) => this.world.groundAt(x, z),
    depth: (x, z) => this.depthAt(x, z),
    surface: (x, z) => (this.world.onRoad(x, z) ? 1 : CAR.OFFROAD),
    obstacles: (x, z, r) => this.obstaclesFor(x, z, r),
  };
  private readonly walkerWorld: WalkerWorld = {
    height: (x, z) => this.world.groundAt(x, z),
    depth: (x, z) => this.depthAt(x, z),
    obstacles: (x, z, r) => this.obstaclesFor(x, z, r),
  };
  readonly birds = new Birds();
  readonly chase: ChaseCamera;
  readonly culler = new DetailCuller();
  /** The land: an empty ocean until the streaming world from world.json replaces it. */
  world: WorldView = new EmptyWorld();
  readonly post: PostFX;

  private readonly ui: HTMLElement;
  private readonly hud: Hud;
  private readonly debug: DebugPanel;
  private chart: Chart | null = null;
  private readonly loop: Loop;

  private time = 0;
  private started = false;
  private swell = 1;
  /** When set, the world streams around this point instead of the player (photo mode). */
  streamFocus: { x: number; z: number } | null = null;
  /** When set, replaces player input (photo mode, demos). */
  scriptedInput: BoatInput | null = null;
  /** Extra per-frame updates (showcase models, tools), called before rendering. */
  readonly onFrame: Array<(dt: number, camera: THREE.PerspectiveCamera) => void> = [];
  readonly stats: FrameStats = { frameMs: 16.7, drawCalls: 0, triangles: 0 };
  private readonly windSample: WindSample = { from: 0, strength: 1, dirX: 0, dirZ: 0 };
  /** Floating origin: the scene is rendered relative to this point (world metres). */
  readonly origin = { x: 0, z: 0 };
  /** Seconds until lit materials are next adopted into the shadow cascades. */
  private adoptTimer = 0;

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

    this.timeOfDay = opts.timeOfDay ?? AFTERNOON;
    this.sky = new Sky(this.scene, this.timeOfDay);
    this.lighting = new Lighting(this.scene, this.timeOfDay);
    this.seabed = new SeabedMap(WORLD.SEABED_SIZE, q.seabedResolution);
    this.ocean = new Ocean(q, this.timeOfDay, this.seabed, this.sky.sunDir);
    this.scene.add(this.ocean.mesh, this.birds.group);

    this.boat = new Boat();
    this.boat.addTo(this.scene);
    this.walker.addTo(this.scene);
    this.fx.addTo(this.scene);

    this.chase = new ChaseCamera(this.renderer.domElement);
    this.post = new PostFX(this.renderer, this.scene, this.chase.camera, q);
    this.lighting.attachCamera(this.chase.camera);
    if (opts.tonemap) this.post.setToneMapping(opts.tonemap);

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
    const world = await OpenWorld.load(this.scene, { onChange: () => this.seabed.invalidate(), renderer: this.renderer });
    this.world = world;
    world.vegetation.detail = this.quality.level.detailDistance;
    // Start where the voyage starts (the timed sailing route), or off a chosen place.
    const route = world.index.testRoutes.find((r) => r.mode === 'boat')?.path;
    const fromRoute = route && route.length > 1 ? { x: route[0]![0], z: route[0]![1], heading: Math.atan2(route[1]![0] - route[0]![0], -(route[1]![1] - route[0]![1])) } : null;
    const spawn = (this.opts.at ? world.spawnNear(this.opts.at) : null) ?? fromRoute ?? { x: 0, z: 0, heading: Math.PI / 2 };
    this.boat.place(spawn.x, spawn.z, spawn.heading);
    this.recentre(spawn.x, spawn.z, true);
    // Debug teleport: the boat jumps there (out of the vehicle first); the world streams in around it.
    this.chart = new Chart(this.ui, world.index, world.coords, this.opts.debug ? (x, z) => this.teleport(x, z) : null);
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
    this.hud.showToast('Hold <kbd>W</kbd> to raise the sail · <kbd>E</kbd> near the shore to go ashore', 7);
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
    this.lighting.setShadowMapSize(level.shadowMapSize);
    this.sky.setCloudLayers(level.cloudLayers);
    this.seabed.setResolution(level.seabedResolution);
    this.culler.factor = level.detailDistance;
    this.fx.amount = Math.min(1, level.detailDistance);
    if (this.world instanceof OpenWorld) this.world.vegetation.detail = level.detailDistance;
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
    this.lighting.cameraChanged();
  };

  // --- Simulation (fixed step) ---------------------------------------------

  private fixedUpdate(dt: number): void {
    this.time += dt;
    const s = this.boat.state;
    this.sampleWind(s.x, s.z, s.heading);
    if (this.states.state !== 'SAILING') return;
    if (this.mode !== 'boat') {
      if (this.mode === 'drive' && this.driving) {
        const drive = this.scriptedDrive ?? (this.started ? { steer: this.input.axis('steer'), throttle: this.input.axis('sail'), handbrake: this.input.isDown('handbrake') } : { steer: 0, throttle: 0 });
        const hit = this.driving.fixedUpdate(dt, drive, this.carWorld);
        if (hit > 3) this.events.emit('boat:collided', { speed: hit });
      } else if (this.mode === 'foot') {
        const walk = this.started ? { move: this.input.axis('sail'), turn: this.input.axis('steer'), run: this.input.isDown('run') } : { move: 0, turn: 0 };
        this.walker.fixedUpdate(dt, walk, this.walkerWorld);
      }
      // The boat waits at anchor: sail furled, drifting to a stop.
      this.boat.fixedUpdate(dt, { steer: 0, sail: -1 }, this.windSample, this.colliders, 1);
      return;
    }
    const input = this.scriptedInput ?? (this.started ? { steer: this.input.axis('steer'), sail: this.input.axis('sail') } : { steer: 0, sail: 0 });
    const impact = this.boat.fixedUpdate(dt, input, this.windSample, this.colliders, 1);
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
      this.boat.fixedUpdate(dt, input, this.windSample, this.colliders, 1);
      this.recentre(s.x, s.z);
      this.ocean.update(this.time, s.x, s.z, this.origin.x, this.origin.z);
      this.boat.render(1, dt, this.windSample, heightAt);
    }
  }

  // --- Rendering (per frame) -----------------------------------------------

  private render(alpha: number, dt: number): void {
    this.renderer.info.reset();
    const changed = this.quality.sample(dt);
    if (changed) this.applyQuality(changed, 'auto');

    if (this.input.pressed('debug')) this.debug.toggle();
    if (this.started && this.input.pressed('map')) this.chart?.toggle(this.playerPose());
    if (this.input.pressed('zoomIn')) this.chase.zoom(-1);
    if (this.input.pressed('zoomOut')) this.chase.zoom(1);
    if (this.started && this.input.pressed('interact')) this.interact();
    if (this.started && this.input.pressed('recover')) this.recover();
    this.spawnHarbourVehicles();

    globalUniforms.uTime.value = this.time;
    globalUniforms.uWind.value.set(this.windSample.dirX, this.windSample.dirZ);
    // Wind off: trees, grass and flags stand almost still.
    globalUniforms.uWindStrength.value = settings.get('wind') ? this.windSample.strength : 0.08;

    const heightAt = (x: number, z: number): number => this.ocean.heightAt(x, z, this.time);
    const pos = this.mode === 'drive' && this.driving ? this.driving.renderPosition : this.mode === 'foot' ? this.walker.renderPosition : this.boat.renderPosition;

    let sheltered = 0;
    for (const r of this.world.sheltered) {
      const d = Math.hypot(r.x - pos.x, r.z - pos.z);
      sheltered = Math.max(sheltered, 1 - Math.min(1, Math.max(0, (d - r.radius * 0.6) / (r.radius * 0.4))));
    }
    this.swell = damp(this.swell, 1 - sheltered * (1 - WORLD.SHELTERED_SWELL), 0.8, dt);
    this.ocean.setSwell(this.swell);
    this.recentre(pos.x, pos.z);
    this.ocean.update(this.time, pos.x, pos.z, this.origin.x, this.origin.z);

    this.boat.render(alpha, dt, this.windSample, heightAt);
    const ground = (x: number, z: number): number => this.world.groundAt(x, z) ?? 0;
    // Keep the camera above both the water and the ground.
    const floor = (x: number, z: number): number => Math.max(heightAt(x, z), this.world.groundAt(x, z) ?? -1e9);
    // Parked vehicles past VEHICLE_DRAW are a few pixels: hidden and not animated.
    const far = VEHICLE_DRAW * this.quality.level.detailDistance;
    for (const v of this.vehicles) {
      const show = v === this.driving || Math.hypot(v.state.x - pos.x, v.state.z - pos.z) < far;
      if (v.model) v.model.object.visible = show;
      if (show) v.render(v === this.driving ? alpha : 1, dt, ground, this.chase.camera);
    }
    if (this.mode === 'drive' && this.driving) {
      const v = this.driving;
      v.wheelPoints().forEach((w, i) => {
        const g = this.world.groundAt(w.x, w.z);
        if (g === undefined) return;
        const depth = Math.max(0, (this.world.waterAt(w.x, w.z)?.level ?? -1e9) - g);
        this.fx.wheel(`${v.spec.id}:${i}`, { ...w, y: g, depth, surface: this.world.surfaceAt(w.x, w.z) }, dt, ground);
      });
      this.chase.update(dt, pos, v.renderHeading, v.state.vx, v.state.vz, v.roll * 0.5, floor);
    } else if (this.mode === 'foot') {
      this.walker.render(alpha, dt, ground);
      const w = this.walker.state;
      this.chase.update(dt, pos, this.walker.renderHeading, Math.sin(w.heading) * w.speed, -Math.cos(w.heading) * w.speed, 0, floor);
    } else {
      this.chase.update(dt, pos, this.boat.renderHeading, this.boat.state.vx, this.boat.state.vz, this.boat.roll, heightAt);
    }
    this.boat.updateDetail(this.chase.camera);
    this.fx.update(dt);
    const cam = this.chase.camera;
    this.sky.update(cam, dt, this.windSample.dirX, this.windSample.dirZ, this.windSample.strength);
    if (this.world instanceof OpenWorld && this.scene.fog instanceof THREE.Fog) this.world.silhouetteRange = this.scene.fog.far;
    this.world.update(dt, this.time, this.streamFocus?.x ?? pos.x, this.streamFocus?.z ?? pos.z);
    this.birds.update(dt, pos.x, pos.z, this.world.loadedCentres());

    // Shadows and seabed follow what the camera is looking at.
    const focus = this.chase.override ? new THREE.Vector3(this.chase.override.target.x, 0, this.chase.override.target.z) : pos;
    this.lighting.followPlayer(pos.x, pos.y, pos.z);
    for (const f of this.onFrame) f(dt, cam);
    this.culler.update(dt, this.chase.camera.position);
    // Floating origin: render everything relative to `origin` so float32 GPU maths
    // stays precise hundreds of kilometres from (0, 0). The simulation stays in world metres.
    const { x: ox, z: oz } = this.origin;
    this.scene.position.set(-ox, 0, -oz);
    cam.position.x -= ox;
    cam.position.z -= oz;
    cam.updateMatrixWorld();
    this.adoptTimer -= dt;
    if (this.adoptTimer <= 0) {
      this.adoptTimer = 1;
      this.lighting.adoptMaterials();
    }
    this.lighting.beforeRender(ox, oz);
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
      this.updateHud(dt);
      this.updateShoreHint(dt);
    }
    this.updateDebug(dt);
    this.chart?.update(this.playerPose());
    this.input.endFrame();
  }

  // --- Boat, on foot, driving ---------------------------------------------

  /**
   * E: step ashore from a slow boat; get into a vehicle within reach; step out of the vehicle;
   * board the boat when it is near (or call it to the nearest water within CALL_BOAT_RANGE).
   */
  interact(): void {
    if (this.mode === 'boat') {
      const s = this.boat.state;
      if (Math.hypot(s.vx, s.vz) > 3) {
        this.hud.showToast('Slow down (<kbd>S</kbd>) to step ashore', 3);
        return;
      }
      const spot = this.findFooting(s.x, s.z, ASHORE_RANGE);
      if (!spot) {
        this.hud.showToast('Sail onto a beach or closer to the shore to step ashore', 3);
        return;
      }
      this.walkAt(spot.x, spot.z, spot.heading);
      this.hud.showToast('<strong>Ashore</strong><br><span><kbd>W</kbd>/<kbd>S</kbd> walk · <kbd>A</kbd>/<kbd>D</kbd> turn · <kbd>Shift</kbd> run · <kbd>E</kbd> get in a vehicle or board the boat</span>', 6);
      return;
    }
    if (this.mode === 'drive' && this.driving) {
      const v = this.driving;
      if (v.speed > 2.5) {
        this.hud.showToast('Stop to get out', 2);
        return;
      }
      this.getOut(v);
      return;
    }
    // On foot: the nearest vehicle within reach, else the boat.
    const w = this.walker.state;
    const v = this.vehicleNear(w.x, w.z);
    if (v) {
      this.getIn(v);
      return;
    }
    const b = this.boat.state;
    if (Math.hypot(b.x - w.x, b.z - w.z) > BOARD_RANGE + this.boat.halfLength) {
      const spot = this.findMooring(w.x, w.z, CALL_BOAT_RANGE);
      if (!spot) {
        this.hud.showToast("Walk to the water's edge to call the boat", 3);
        return;
      }
      this.boat.place(spot.x, spot.z, spot.heading);
    }
    this.board();
  }

  /** R: put a stuck, stalled or flipped vehicle back on the nearest dry, level ground. */
  recover(): void {
    const v = this.mode === 'drive' ? this.driving : null;
    if (!v) return;
    const s = v.state;
    const spot = this.findLanding(s.x, s.z, 250, v.params.RADIUS);
    if (!spot) {
      this.hud.showToast('Nowhere dry nearby to recover to', 3);
      return;
    }
    v.place(spot.x, spot.z, spot.heading);
    this.chase.snap();
    this.hud.showToast(`${v.spec.title} recovered`, 2);
  }

  /** Photo mode and tests: park a vehicle at the nearest free spot to x/z and drive it. False if none. */
  parkVehicle(id: VehicleId, x: number, z: number, heading: number, opts: { exact?: boolean } = {}): boolean {
    let v = this.vehicles.find((q) => q.spec.id === id);
    if (!v) {
      v = new Vehicle(VEHICLES[id]);
      v.addTo(this.scene);
      this.vehicles.push(v);
    }
    const spot = opts.exact ? { x, z } : this.findLanding(x, z, 150, v.params.RADIUS);
    if (!spot) return false;
    v.place(spot.x, spot.z, heading);
    this.getIn(v);
    this.chase.snap();
    return true;
  }

  /** The player on foot at x/z (world metres). */
  walkAt(x: number, z: number, heading: number): void {
    if (this.driving) this.driving.setDriven(false);
    this.driving = null;
    this.walker.place(x, z, heading);
    this.walker.root.visible = true;
    this.mode = 'foot';
    this.boat.state.sail = 0;
    this.chase.setProfile(FOOT_CAMERA, heading);
    this.hintCooldown = 20;
  }

  private getIn(v: Vehicle): void {
    this.walker.root.visible = false;
    this.driving = v;
    v.setDriven(true);
    this.mode = 'drive';
    this.boat.state.sail = 0;
    this.chase.setProfile(CAR_CAMERA, v.state.heading);
    this.hud.showToast(`<strong>${v.spec.title}</strong><br><span><kbd>W</kbd>/<kbd>S</kbd> drive · <kbd>A</kbd>/<kbd>D</kbd> steer · <kbd>Space</kbd> handbrake · <kbd>R</kbd> recover · <kbd>E</kbd> get out</span>`, 5);
    this.hintCooldown = 20;
  }

  /** Step out on the driver's side (left), or the other side, or behind. */
  private getOut(v: Vehicle): void {
    const s = v.state;
    const half = v.model ? v.model.info.width / 2 : 1;
    const rx = Math.cos(s.heading), rz = Math.sin(s.heading);
    const fx = Math.sin(s.heading), fz = -Math.cos(s.heading);
    const tries: Array<[number, number]> = [[-rx * (half + 0.8), -rz * (half + 0.8)], [rx * (half + 0.8), rz * (half + 0.8)], [-fx * 4, -fz * 4]];
    const out = tries.map(([dx, dz]) => ({ x: s.x + dx, z: s.z + dz })).find((q) => this.canStand(q.x, q.z)) ?? { x: s.x + tries[0]![0], z: s.z + tries[0]![1] };
    v.setDriven(false);
    this.fx.release(`${v.spec.id}:`);
    this.walkAt(out.x, out.z, s.heading);
  }

  private board(): void {
    if (this.driving) this.driving.setDriven(false);
    this.driving = null;
    this.walker.root.visible = false;
    this.mode = 'boat';
    this.chase.setProfile(BOAT_CAMERA, this.boat.state.heading);
    this.hud.showToast('Back aboard · <kbd>W</kbd> to raise the sail', 3);
    this.hintCooldown = 30;
  }

  private vehicleNear(x: number, z: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bd = Infinity;
    for (const v of this.vehicles) {
      if (!v.spec.drivable || !v.near(x, z)) continue;
      const d = Math.hypot(v.state.x - x, v.state.z - z);
      if (d < bd) [best, bd] = [v, d];
    }
    return best;
  }

  /** Water over the ground (m): 0 on dry land, Infinity where nothing is loaded. */
  private depthAt(x: number, z: number): number {
    const g = this.world.groundAt(x, z);
    if (g === undefined) return Infinity;
    return Math.max(0, (this.world.waterAt(x, z)?.level ?? 0) - g);
  }

  /** World obstacles plus the parked vehicles (the one doing the asking skips itself by distance). */
  private obstaclesFor(x: number, z: number, r: number): readonly Collider[] {
    const base = this.world.obstaclesNear(x, z, r);
    const extra: Collider[] = [];
    for (const v of this.vehicles) {
      if (v === this.driving && this.mode === 'drive') continue;
      const vr = v.params.RADIUS;
      const d = Math.hypot(v.state.x - x, v.state.z - z);
      if (d < 0.3 || d > r + vr + 4) continue;
      extra.push(circleCollider(v.state.x, v.state.z, vr));
    }
    return extra.length ? [...base, ...extra] : base;
  }

  /** Harbour vehicles: parked side by side near the first stop of each loaded place, once. */
  private spawnHarbourVehicles(): void {
    if (!(this.world instanceof OpenWorld)) return;
    for (const id of this.world.loadedIds()) {
      if (this.harbours.has(id)) continue;
      const p = this.world.place(id);
      const stop = p?.stops[0];
      if (!p || !stop) continue;
      const fleet = harbourFleet(p.mode, p.id);
      const hx = p.x + stop.x, hz = p.y + stop.y;
      if (this.world.groundAt(hx, hz) === undefined) continue;
      this.harbours.add(id);
      if (!fleet.length) continue;
      const spot = this.findLanding(hx, hz, 300, CAR.RADIUS + 2);
      if (!spot) continue;
      // Side by side, 3.5 m apart, square to the parking heading.
      const rx = Math.cos(spot.heading), rz = Math.sin(spot.heading);
      fleet.forEach((spec, i) => {
        const off = (i - (fleet.length - 1) / 2) * 3.5;
        const v = new Vehicle(spec);
        v.addTo(this.scene);
        v.place(spot.x + rx * off, spot.z + rz * off, spot.heading);
        this.vehicles.push(v);
      });
    }
  }

  /** Can the walker stand here: loaded, dry or shallow, not inside an obstacle? */
  private canStand(x: number, z: number): boolean {
    if (this.world.groundAt(x, z) === undefined || this.depthAt(x, z) > 0.4) return false;
    for (const c of this.obstaclesFor(x, z, 2)) if (resolveCircleAgainst(c, x, z, 0.4)) return false;
    return true;
  }

  /** Nearest dry footing around x/z (stepping ashore from the boat). */
  private findFooting(x: number, z: number, range: number): { x: number; z: number; heading: number } | null {
    for (let r = 2; r <= range; r += 2) {
      const n = Math.max(12, Math.round(r * 1.5));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.sin(a) * r, pz = z - Math.cos(a) * r;
        if (this.canStand(px, pz) && this.depthAt(px, pz) <= 0) return { x: px, z: pz, heading: Math.atan2(px - x, -(pz - z)) };
      }
    }
    return null;
  }

  /** Is x/z a place a vehicle can stand: dry, fairly level, clear of buildings and of the water's edge? */
  private canPark(x: number, z: number, radius: number = CAR.RADIUS): boolean {
    const h = this.world.groundAt(x, z);
    if (h === undefined || this.depthAt(x, z) > 0) return false;
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]] as const) {
      const n = this.world.groundAt(x + dx, z + dz);
      if (n === undefined || this.depthAt(x + dx, z + dz) > 0 || Math.abs(n - h) > 1.6) return false;
    }
    for (const c of this.obstaclesFor(x, z, radius + 1)) if (resolveCircleAgainst(c, x, z, radius + 0.5)) return false;
    return true;
  }

  /** Nearest parking spot on land around x/z, preferring a road a little further over open ground. */
  private findLanding(x: number, z: number, range: number, radius: number = CAR.RADIUS): { x: number; z: number; heading: number } | null {
    let first: { x: number; z: number; r: number; heading: number } | null = null;
    for (let r = 4; r <= range; r += 4) {
      if (first && r > first.r + 40) break;
      const n = Math.max(12, Math.round(r / 3));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.sin(a) * r;
        const pz = z - Math.cos(a) * r;
        if (!this.canPark(px, pz, radius)) continue;
        // Along the road (either way) or facing inland, whichever has open ground ahead.
        const away = Math.atan2(px - x, -(pz - z));
        const road = this.world.roadDirection(px, pz);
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

  /** Can a vehicle drive `dist` metres straight ahead from x/z without hitting water or a building? */
  private clearAhead(x: number, z: number, heading: number, dist: number): boolean {
    const fx = Math.sin(heading);
    const fz = -Math.cos(heading);
    for (let d = 2; d <= dist; d += 2) {
      const px = x + fx * d;
      const pz = z + fz * d;
      if (!isLand(this.carWorld, px, pz)) return false;
      for (const c of this.world.obstaclesNear(px, pz, CAR.RADIUS + 1)) if (resolveCircleAgainst(c, px, pz, CAR.RADIUS)) return false;
    }
    return true;
  }

  /** Nearest open water around x/z deep enough for the boat and clear of the coast. */
  private findMooring(x: number, z: number, range: number): { x: number; z: number; heading: number } | null {
    for (let r = 6; r <= range; r += 4) {
      const n = Math.max(12, Math.round(r / 3));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.sin(a) * r;
        const pz = z - Math.cos(a) * r;
        if (this.depthAt(px, pz) < 1.5 || (this.world.waterAt(px, pz)?.kind ?? 'sea') !== 'sea') continue;
        if (this.colliders.some((c) => resolveCircleAgainst(c, px, pz, BOAT.RADIUS + 2))) continue;
        // Bow out to sea.
        return { x: px, z: pz, heading: Math.atan2(px - x, -(pz - z)) };
      }
    }
    return null;
  }

  /** A gentle prompt when stepping ashore, getting in or boarding is possible. */
  private updateShoreHint(dt: number): void {
    this.hintCooldown -= dt;
    this.hintTimer -= dt;
    if (this.hintTimer > 0 || this.hintCooldown > 0) return;
    this.hintTimer = 0.6;
    if (this.mode === 'boat') {
      const s = this.boat.state;
      if (Math.hypot(s.vx, s.vz) < 3 && this.findFooting(s.x, s.z, 20)) {
        this.hud.showToast('Press <kbd>E</kbd> to step ashore', 4);
        this.hintCooldown = 45;
      }
    } else if (this.mode === 'foot') {
      const w = this.walker.state;
      const v = this.vehicleNear(w.x, w.z);
      const b = this.boat.state;
      if (v) {
        this.hud.showToast(`Press <kbd>E</kbd> to drive the ${v.spec.title}`, 4);
        this.hintCooldown = 30;
      } else if (Math.hypot(b.x - w.x, b.z - w.z) < BOARD_RANGE + this.boat.halfLength) {
        this.hud.showToast('Press <kbd>E</kbd> to board the boat', 4);
        this.hintCooldown = 45;
      }
    } else if (this.driving && this.driving.stuckFor > 3) {
      this.hud.showToast('Stuck? Press <kbd>R</kbd> to recover', 4);
      this.hintCooldown = 20;
    }
  }

  /** Where the player is (boat, walker or vehicle), interpolated for rendering. */
  private playerPose(): { x: number; z: number; heading: number } {
    if (this.mode === 'drive' && this.driving) {
      const p = this.driving.renderPosition;
      return { x: p.x, z: p.z, heading: this.driving.renderHeading };
    }
    if (this.mode === 'foot') {
      const p = this.walker.renderPosition;
      return { x: p.x, z: p.z, heading: this.walker.renderHeading };
    }
    const p = this.boat.renderPosition;
    return { x: p.x, z: p.z, heading: this.boat.renderHeading };
  }

  /** HUD on land: speed, surface, water. */
  private groundHud(x: number, z: number): NonNullable<HudData['drive']> {
    const depth = this.depthAt(x, z);
    if (this.mode === 'drive' && this.driving) {
      const v = this.driving;
      const fwd = v.forwardSpeed;
      const status = v.state.stalled ? 'stalled' : depth > v.params.FORD ? 'deep water' : depth > 0 ? 'fording' : undefined;
      const hint = v.state.stalled ? 'R · recover to shore' : depth > v.params.FORD ? 'Deep: keep under 10 km/h' : 'E · get out · R · recover';
      return { kmh: Math.abs(fwd) * CAR.KMH_PER_UNIT, onRoad: this.world.onRoad(x, z), reverse: fwd < -0.3, ...(status ? { status } : {}), hint };
    }
    const w = this.walker.state;
    return { kmh: Math.abs(w.speed) * CAR.KMH_PER_UNIT, onRoad: this.world.onRoad(x, z), reverse: w.speed < -0.3, ...(depth > 0 ? { status: 'wading' } : {}), hint: 'E · get in or board · Shift · run' };
  }

  /** Debug: move the boat to a world point (leaving any vehicle behind). */
  teleport(x: number, z: number): void {
    if (this.mode !== 'boat') this.board();
    this.boat.place(x, z, this.boat.state.heading);
    this.recentre(x, z, true);
    this.chase.snap();
  }

  private recentre(x: number, z: number, force = false): void {
    if (!force && Math.hypot(x - this.origin.x, z - this.origin.z) < WORLD.ORIGIN_RECENTRE) return;
    this.origin.x = Math.round(x / WORLD.ORIGIN_SNAP) * WORLD.ORIGIN_SNAP;
    this.origin.z = Math.round(z / WORLD.ORIGIN_SNAP) * WORLD.ORIGIN_SNAP;
  }

  /** Coast colliders of the loaded places. */
  private get colliders(): readonly Collider[] {
    return this.world.colliders;
  }

  private updateHud(dt: number): void {
    const s = this.playerPose();
    const twa = trueWindAngle(this.boat.state.heading, this.windSample.from);
    this.hud.update(dt, {
      heading: s.heading,
      speedKnots: this.boat.speed * BOAT.KNOTS_PER_UNIT,
      sail: this.boat.state.sail,
      windFrom: this.windSample.from,
      windStrength: this.windSample.strength,
      pointOfSail: pointOfSail(twa),
      efficiency: sailEfficiency(twa),
      next: null,
      where: this.world.whereIs(s.x, s.z),
      timeLapse: 1,
      ...(this.mode === 'boat' ? {} : { drive: this.groundHud(s.x, s.z) }),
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
        ['state', `${this.states.state ?? '-'} · ${this.mode}${this.driving ? ` (${this.driving.spec.id})` : ''}`],
        ['pos', `${s.x.toFixed(0)}, ${s.z.toFixed(0)}`],
        ['heading', deg(s.heading)],
        ['speed', `${this.boat.speed.toFixed(2)} m/s`],
        ['origin', `${this.origin.x}, ${this.origin.z}`],
        ['wind from', `${deg(this.windSample.from)} × ${this.windSample.strength.toFixed(2)}`],
        ['twa', deg(trueWindAngle(s.heading, this.windSample.from))],
        ['swell', this.swell.toFixed(2)],
        ['places', this.world.loadedIds().join(', ') || '-'],
        ...(this.world instanceof OpenWorld ? this.openWorldLines(this.world, s.x, s.z) : []),
      ],
    });
  }

  private openWorldLines(w: OpenWorld, x: number, z: number): Array<[string, string]> {
    const st = w.stats();
    const ms = w.buildMs.length ? w.buildMs.reduce((a, b) => a + b, 0) / w.buildMs.length : 0;
    const real = w.coords.gameToReal(x, z);
    return [
      ['tiles', `${st.tiles} · ${(st.triangles / 1000).toFixed(0)}k tris · ${st.pending} building · ${ms.toFixed(0)} ms`],
      ['lat/lon', formatLatLon(real)],
    ];
  }

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.chase.dispose();
    this.world.dispose();
    this.boat.dispose();
    for (const v of this.vehicles) v.dispose();
    this.fx.dispose();
    this.walker.dispose();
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
