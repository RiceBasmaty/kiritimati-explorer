/**
 * Driving effects, two draw calls for every vehicle together:
 * - particles (one pooled THREE.Points): dust on tracks, gravel, sand and snow, clods on mud,
 *   spray from wheels in water and a splash when a vehicle drives into it;
 * - tyre tracks (one ring buffer of ground quads): pressed into sand, mud, snow and, faintly,
 *   grass and tracks; they fade out over TRACK_LIFE seconds.
 *
 * Everything is in world metres (the scene's floating origin moves it like the rest of the world)
 * and uses the scene's fog and haze. Nothing here touches physics.
 */
import * as THREE from 'three';
import { Surface } from '../world/terrain/PlaceTerrain';

const MAX_PARTICLES = 600;
const MAX_TRACKS = 1600;
/** Seconds a tyre track takes to fade away. */
const TRACK_LIFE = 45;
/** A new track segment every this many metres. */
const TRACK_STEP = 0.45;
const GRAVITY = 9.8;

/** What a surface throws up: colour, how much, how heavy; and how deep a track it keeps. */
interface SurfaceFx {
  colour: number;
  /** Particles per metre travelled per wheel, at full effect. */
  rate: number;
  /** Size of a puff (m). */
  size: number;
  /** 0 = hangs in the air (dust), 1 = falls like a stone (mud). */
  weight: number;
  /** Track darkness 0..1 (0 = no track). */
  track: number;
  trackColour: number;
}

const NONE: SurfaceFx = { colour: 0, rate: 0, size: 0, weight: 0, track: 0, trackColour: 0 };
const FX: Partial<Record<number, SurfaceFx>> = {
  [Surface.Beach]: { colour: 0xf0e2bf, rate: 1.2, size: 1.8, weight: 0.25, track: 0.55, trackColour: 0x8a7550 },
  [Surface.Track]: { colour: 0xcdb48c, rate: 1.4, size: 2.6, weight: 0.06, track: 0.25, trackColour: 0x5f4a33 },
  [Surface.Gravel]: { colour: 0xd2c7b2, rate: 1.0, size: 2.2, weight: 0.1, track: 0.15, trackColour: 0x5c5448 },
  [Surface.Rock]: { colour: 0xc9c0b2, rate: 0.35, size: 1.6, weight: 0.12, track: 0, trackColour: 0 },
  [Surface.Grass]: { colour: 0xa3ab78, rate: 0.25, size: 0.9, weight: 0.6, track: 0.18, trackColour: 0x3f4a26 },
  [Surface.Mud]: { colour: 0x5e4a36, rate: 0.9, size: 0.5, weight: 1, track: 0.7, trackColour: 0x3a2c1f },
  [Surface.Snow]: { colour: 0xffffff, rate: 1.3, size: 2, weight: 0.1, track: 0.45, trackColour: 0x9aa6b8 },
};
const SPRAY: SurfaceFx = { colour: 0xffffff, rate: 2.6, size: 1.3, weight: 0.85, track: 0, trackColour: 0 };

/** One wheel's contact this frame (world metres), and what it is doing. */
export interface WheelContact {
  x: number;
  y: number;
  z: number;
  /** Wheel ground speed (m/s, ≥ 0). */
  speed: number;
  /** Sideways slip (m/s, ≥ 0): drifts and handbrake turns throw more. */
  slip: number;
  surface: number | undefined;
  /** Water over the ground here (m). */
  depth: number;
  /** Tyre width (m). */
  width: number;
  /** Unit vector along the wheel's travel (world x/z). */
  dirX: number;
  dirZ: number;
}

/** Per wheel: where its track last ended (both tyre edges) and the emission carry. */
interface WheelTrack {
  x: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
  carry: number;
  wet: boolean;
}

function softSprite(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DriveFX {
  readonly group = new THREE.Group();
  // Particles: structure of arrays.
  private readonly pos = new Float32Array(MAX_PARTICLES * 3);
  private readonly col = new Float32Array(MAX_PARTICLES * 4);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly vel = new Float32Array(MAX_PARTICLES * 3);
  private readonly age = new Float32Array(MAX_PARTICLES).fill(1e9);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly base = new Float32Array(MAX_PARTICLES * 4);
  private readonly grow = new Float32Array(MAX_PARTICLES);
  private readonly weight = new Float32Array(MAX_PARTICLES);
  private next = 0;
  private live = 0;
  private readonly points: THREE.Points;
  private readonly sprite = softSprite();
  // Tracks: 4 vertices per segment.
  private readonly tPos = new Float32Array(MAX_TRACKS * 4 * 3);
  private readonly tCol = new Float32Array(MAX_TRACKS * 4 * 4);
  private readonly tBorn = new Float32Array(MAX_TRACKS).fill(-1e9);
  private readonly tStrength = new Float32Array(MAX_TRACKS);
  private tNext = 0;
  private readonly tracks: THREE.Mesh;
  private time = 0;
  private fadeTimer = 0;
  /** Last track point per wheel key; the carry for particle emission per wheel. */
  private readonly wheels = new Map<string, WheelTrack>();
  private readonly tmp = new THREE.Color();
  /** Quality: 0 turns the effects off, 1 is full. */
  amount = 1;

  constructor() {
    this.group.name = 'drive-fx';
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    const m = new THREE.PointsMaterial({ size: 1, map: this.sprite, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true });
    m.name = 'drive-fx-particles';
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSize;').replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;');
    };
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.name = 'drive-fx-particles';
    // After the water and other transparent surfaces (sorting by object position would put it first).
    this.points.renderOrder = 10;

    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('color', new THREE.BufferAttribute(this.tCol, 4).setUsage(THREE.DynamicDrawUsage));
    const normals = new Float32Array(MAX_TRACKS * 4 * 3);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    tg.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    const idx = new Uint32Array(MAX_TRACKS * 6);
    for (let i = 0; i < MAX_TRACKS; i++) idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    tg.setIndex(new THREE.BufferAttribute(idx, 1));
    const tm = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    tm.name = 'drive-fx-tracks';
    this.tracks = new THREE.Mesh(tg, tm);
    this.tracks.frustumCulled = false;
    this.tracks.receiveShadow = true;
    this.tracks.name = 'drive-fx-tracks';
    this.tracks.renderOrder = -1;
    this.group.add(this.tracks, this.points);
  }

  addTo(parent: THREE.Object3D): void {
    parent.add(this.group);
  }

  /** Counts for the debug panel and budgets. */
  stats(): { particles: number; tracks: number } {
    let tracks = 0;
    for (let i = 0; i < MAX_TRACKS; i++) if (this.time - this.tBorn[i]! < TRACK_LIFE) tracks++;
    return { particles: this.live, tracks };
  }

  /**
   * Effects for one wheel this frame. `key` names the wheel (vehicle id + wheel), so tracks
   * join up from frame to frame. `ground` gives the ground height for laying tracks.
   */
  wheel(key: string, w: WheelContact, dt: number, ground: (x: number, z: number) => number): void {
    if (this.amount <= 0) return;
    let st = this.wheels.get(key);
    if (!st) {
      st = { x: w.x, z: w.z, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, carry: 0, wet: w.depth > 0.05 };
      this.wheels.set(key, st);
      this.edges(st, w, ground);
    }
    const wet = w.depth > 0.05;
    const fx = wet ? SPRAY : FX[w.surface ?? -1] ?? NONE;

    // Splash: driving into water at speed.
    if (wet && !st.wet && w.speed > 2.5) this.burst(w, Math.min(40, 6 + w.speed * 3));
    st.wet = wet;

    // Puffs: per metre travelled, more when sliding; none below walking pace.
    const effort = Math.max(0, w.speed - 1.2) + w.slip * 2.5;
    if (fx.rate > 0 && effort > 0) {
      st.carry += fx.rate * this.amount * effort * dt * (wet ? Math.min(1, w.depth * 3) : 1);
      while (st.carry >= 1) {
        st.carry -= 1;
        this.puff(w, fx, effort);
      }
    } else st.carry = 0;

    // Tracks.
    const moved = Math.hypot(w.x - st.x, w.z - st.z);
    if (moved >= TRACK_STEP) {
      const t = wet ? NONE : fx;
      if (t.track > 0 && moved < 4) this.segment(st, w, t, ground);
      else this.edges(st, w, ground);
      st.x = w.x;
      st.z = w.z;
    }
  }

  /** Forget a wheel (vehicle parked or gone): the next track starts fresh. */
  release(prefix: string): void {
    for (const k of [...this.wheels.keys()]) if (k.startsWith(prefix)) this.wheels.delete(k);
  }

  update(dt: number): void {
    this.time += dt;
    // Particles.
    let live = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const a = (this.age[i]! += dt);
      const L = this.life[i]!;
      const o = i * 3, c = i * 4;
      if (a >= L) {
        this.col[c + 3] = 0;
        this.size[i] = 0;
        continue;
      }
      live++;
      const wgt = this.weight[i]!;
      const drag = Math.exp(-(2.2 - 1.6 * wgt) * dt);
      this.vel[o]! *= drag;
      this.vel[o + 2]! *= drag;
      this.vel[o + 1] = this.vel[o + 1]! * drag - GRAVITY * wgt * dt + (1 - wgt) * 0.25 * dt;
      this.pos[o]! += this.vel[o]! * dt;
      this.pos[o + 1]! += this.vel[o + 1]! * dt;
      this.pos[o + 2]! += this.vel[o + 2]! * dt;
      const k = a / L;
      // Fade in fast, out slowly; dust spreads as it fades.
      const alpha = Math.min(1, k * 8) * (1 - k) ** 1.5;
      this.col[c] = this.base[c]!;
      this.col[c + 1] = this.base[c + 1]!;
      this.col[c + 2] = this.base[c + 2]!;
      this.col[c + 3] = this.base[c + 3]! * alpha;
      this.size[i] = this.base[c + 3]! > 0 ? this.grow[i]! * (0.5 + k * 1.8 * (1 - wgt * 0.7)) : 0;
    }
    this.live = live;
    const g = this.points.geometry;
    g.setDrawRange(0, MAX_PARTICLES);
    for (const n of ['position', 'color', 'aSize']) (g.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
    this.points.visible = live > 0;

    // Tracks fade (every half second is plenty).
    this.fadeTimer -= dt;
    if (this.fadeTimer <= 0) {
      this.fadeTimer = 0.5;
      for (let i = 0; i < MAX_TRACKS; i++) {
        const age = this.time - this.tBorn[i]!;
        const a = age >= TRACK_LIFE ? 0 : this.tStrength[i]! * (1 - age / TRACK_LIFE) ** 0.7;
        for (let v = 0; v < 4; v++) this.tCol[(i * 4 + v) * 4 + 3] = a;
      }
      (this.tracks.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.tracks.geometry.dispose();
    (this.tracks.material as THREE.Material).dispose();
    this.sprite.dispose();
    this.group.removeFromParent();
  }

  // ---------------------------------------------------------------------------

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, colour: number, alpha: number, size: number, life: number, weight: number): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX_PARTICLES;
    const o = i * 3, c = i * 4;
    this.pos[o] = x;
    this.pos[o + 1] = y;
    this.pos[o + 2] = z;
    this.vel[o] = vx;
    this.vel[o + 1] = vy;
    this.vel[o + 2] = vz;
    this.tmp.setHex(colour);
    this.base[c] = this.tmp.r;
    this.base[c + 1] = this.tmp.g;
    this.base[c + 2] = this.tmp.b;
    this.base[c + 3] = alpha;
    this.grow[i] = size;
    this.weight[i] = weight;
    this.age[i] = 0;
    this.life[i] = life;
  }

  private puff(w: WheelContact, fx: SurfaceFx, effort: number): void {
    const r = Math.random;
    const back = 0.4 + r() * 0.6;
    const up = (0.6 + r() * 1.2) * (fx.weight > 0.5 ? 1.6 : 1);
    const side = (r() - 0.5) * 1.6;
    const sp = Math.min(1.5, 0.3 + effort * 0.08);
    // Thrown back and up from behind the tyre.
    const vx = -w.dirX * back * w.speed * 0.35 * sp + w.dirZ * side;
    const vz = -w.dirZ * back * w.speed * 0.35 * sp - w.dirX * side;
    const spray = fx === SPRAY;
    const life = spray ? 0.8 + r() * 0.5 : fx.weight > 0.7 ? 0.7 + r() * 0.5 : 2 + r() * 2.5;
    // A rooster tail of spray; dust rolls up behind the wheel and hangs.
    const vy = spray ? (2.5 + r() * 3) * Math.min(1.6, 0.4 + w.speed * 0.12) : up * sp;
    this.spawn(w.x - w.dirX * 0.5, w.y + 0.3 + (w.depth > 0 ? w.depth : 0), w.z - w.dirZ * 0.5, vx, vy, vz, fx.colour, spray ? 0.9 : 0.7, fx.size * (0.7 + r() * 0.6), life, fx.weight);
  }

  private burst(w: WheelContact, n: number): void {
    for (let k = 0; k < n * this.amount; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = 1 + Math.random() * 3;
      this.spawn(w.x, w.y + w.depth + 0.1, w.z, Math.cos(a) * out + w.dirX * w.speed * 0.3, 2.5 + Math.random() * 3.5, Math.sin(a) * out + w.dirZ * w.speed * 0.3, SPRAY.colour, 0.95, 1 + Math.random() * 0.8, 0.9 + Math.random() * 0.5, 0.95);
    }
  }

  /** Remember the tyre's left and right edges at the wheel (the start of the next segment). */
  private edges(st: WheelTrack, w: WheelContact, ground: (x: number, z: number) => number): void {
    const hw = w.width / 2;
    const px = -w.dirZ * hw, pz = w.dirX * hw;
    st.lx = w.x + px;
    st.lz = w.z + pz;
    st.ly = ground(w.x + px, w.z + pz) + 0.03;
    st.rx = w.x - px;
    st.rz = w.z - pz;
    st.ry = ground(w.x - px, w.z - pz) + 0.03;
  }

  private segment(st: WheelTrack, w: WheelContact, fx: SurfaceFx, ground: (x: number, z: number) => number): void {
    const i = this.tNext;
    this.tNext = (this.tNext + 1) % MAX_TRACKS;
    const p = this.tPos, o = i * 12;
    // Start edge (from the last segment), then the new edge.
    p[o] = st.lx;
    p[o + 1] = st.ly;
    p[o + 2] = st.lz;
    p[o + 3] = st.rx;
    p[o + 4] = st.ry;
    p[o + 5] = st.rz;
    this.edges(st, w, ground);
    p[o + 6] = st.lx;
    p[o + 7] = st.ly;
    p[o + 8] = st.lz;
    p[o + 9] = st.rx;
    p[o + 10] = st.ry;
    p[o + 11] = st.rz;
    this.tmp.setHex(fx.trackColour);
    for (let v = 0; v < 4; v++) this.tCol.set([this.tmp.r, this.tmp.g, this.tmp.b, fx.track], (i * 4 + v) * 4);
    this.tBorn[i] = this.time;
    this.tStrength[i] = fx.track;
    const pa = this.tracks.geometry.getAttribute('position') as THREE.BufferAttribute;
    pa.needsUpdate = true;
    (this.tracks.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }
}
