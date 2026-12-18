/**
 * Plants and rocks around the player: asks the scatter worker for cells (grass layer near,
 * big layer out to each kind's `far`), packs the instances of each kind by distance into a
 * full mesh, a simple mesh and a baked impostor, and offers trees and boulders as obstacles.
 *
 * Instances are stored relative to an anchor near the player (re-anchored on each pack), so
 * float precision holds anywhere in the 40 km world.
 */
import * as THREE from 'three';
import { paletteFor } from '../../palettes';
import { impostorMaterial, plantMaterial, vegetationUniforms } from '../../render/vegetationMaterials';
import { type CircleCollider, circleCollider } from '../colliders';
import type { PlaceFile, PlaceHeader } from '../data/format';
import { placeholder } from './placeholders';
import { CELL, SCATTER, type ScatterKind, type ScatterLayer, STRIDE } from './rules';
import type { ScatterIn, ScatterOut } from './scatter.worker';

const MAX_IN_FLIGHT = 3;
/** Re-pack when the player has moved this far (m): grass, and everything else. */
const REPACK_GRASS = 3;
const REPACK_BIG = 20;
/** Sink (m) under the sampled ground, growing with distance (coarser terrain detail). */
const sinkAt = (d: number): number => (d < 70 ? 0.05 : Math.min(1.2, 0.05 + (d - 70) * 0.0012));

interface Cell {
  layer: ScatterLayer;
  x0: number;
  y0: number;
  state: 'pending' | 'ready';
  data: Map<string, Float32Array>;
  colliders: CircleCollider[];
}

interface Place {
  header: PlaceHeader;
  palette: string;
  kinds: readonly ScatterKind[];
  cells: Map<string, Cell>;
}

interface KindMeshes {
  kind: ScatterKind;
  lod0: THREE.InstancedMesh;
  lod1: THREE.InstancedMesh | null;
}

interface Impostors {
  mesh: THREE.InstancedMesh;
  cell: THREE.InstancedBufferAttribute;
  card: THREE.InstancedBufferAttribute;
  rects: Map<string, [number, number, number, number]>;
}

export class Vegetation {
  readonly group = new THREE.Group();
  private readonly worker: Worker;
  private readonly places = new Map<string, Place>();
  private readonly meshes = new Map<string, KindMeshes>();
  private readonly impostors = new Map<string, Impostors>();
  private inFlight = 0;
  private player = { x: 0, z: 0 };
  private packedAt = { grass: { x: Infinity, z: Infinity }, big: { x: Infinity, z: Infinity } };
  private dirty = { grass: false, big: false };
  private acc = Infinity;
  /** Cells wanted but not yet requested, at the last schedule. */
  private missing = -1;
  private readonly anchor = new THREE.Vector2();
  private detailK = 1;
  /** Cell build times (ms), for the debug panel. */
  readonly buildMs: number[] = [];

  constructor(private readonly renderer: THREE.WebGLRenderer | null) {
    this.group.name = 'vegetation';
    this.worker = new Worker(new URL('./scatter.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<ScatterOut>) => this.onCell(e.data);
  }

  addPlace(header: PlaceHeader, file: PlaceFile): void {
    const palette = paletteFor(header).name;
    const kinds = SCATTER[palette] ?? [];
    if (!kinds.length) return;
    this.places.set(header.id, { header, palette, kinds, cells: new Map() });
    this.worker.postMessage({ type: 'place', header, file } satisfies ScatterIn);
    for (const k of kinds) this.ensureMeshes(palette, k);
    if (kinds.some((k) => k.mid < k.far)) this.ensureImpostors(palette, kinds);
  }

  dropPlace(id: string): void {
    if (!this.places.delete(id)) return;
    this.worker.postMessage({ type: 'drop', id } satisfies ScatterIn);
    this.dirty.grass = this.dirty.big = true;
  }

  /** Quality's detail distance: every range (near, mid, far) scales with it. */
  set detail(k: number) {
    if (k === this.detailK) return;
    this.detailK = k;
    vegetationUniforms.uDetail.value = k;
    this.dirty.grass = this.dirty.big = true;
  }

  /** Call every frame with the player's world position. */
  update(dt: number, x: number, z: number): void {
    this.player = { x, z };
    this.acc += dt;
    if (this.acc >= 0.25) {
      this.acc = 0;
      this.schedule();
    }
    for (const layer of ['grass', 'big'] as const) {
      const p = this.packedAt[layer];
      if (this.dirty[layer] || Math.hypot(x - p.x, z - p.z) > (layer === 'grass' ? REPACK_GRASS : REPACK_BIG)) this.pack(layer);
    }
  }

  /** Resolves once every cell the player's position wants is scattered and packed. */
  settled(): Promise<void> {
    return new Promise((resolve) => {
      const check = (): void => {
        if (!this.inFlight && this.missing === 0 && !this.dirty.grass && !this.dirty.big && this.places.size) resolve();
        else setTimeout(check, 100);
      };
      this.acc = Infinity;
      check();
    });
  }

  /** Trees and boulders near a world point. */
  obstaclesNear(x: number, z: number, r: number): CircleCollider[] {
    const out: CircleCollider[] = [];
    const size = CELL.big;
    for (const p of this.places.values()) {
      const lx = x - p.header.x, ly = z - p.header.y;
      for (let cy = Math.floor((ly - r - 4) / size); cy <= Math.floor((ly + r + 4) / size); cy++)
        for (let cx = Math.floor((lx - r - 4) / size); cx <= Math.floor((lx + r + 4) / size); cx++) {
          const c = p.cells.get(`big:${cx * size}:${cy * size}`);
          if (!c) continue;
          for (const k of c.colliders) if (Math.hypot(k.x - x, k.z - z) < k.r + r) out.push(k);
        }
    }
    return out;
  }

  stats(): { cells: number; instances: number; triangles: number; drawCalls: number } {
    let cells = 0, instances = 0, triangles = 0, drawCalls = 0;
    for (const p of this.places.values()) cells += p.cells.size;
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh && o.visible && o.count > 0) {
        instances += o.count;
        const g = o.geometry;
        triangles += ((g.index ? g.index.count : g.attributes.position!.count) / 3) * o.count;
        drawCalls++;
      }
    });
    return { cells, instances, triangles, drawCalls };
  }

  dispose(): void {
    this.worker.terminate();
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) {
        o.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    for (const i of this.impostors.values()) (i.mesh.material as THREE.MeshLambertMaterial).map?.dispose();
  }

  // ---------------------------------------------------------------------------

  private far(p: Place, layer: ScatterLayer): number {
    return Math.max(0, ...p.kinds.filter((k) => k.layer === layer).map((k) => k.far)) * this.detailK;
  }

  private schedule(): void {
    const todo: Array<{ p: Place; key: string; layer: ScatterLayer; x0: number; y0: number; d: number }> = [];
    for (const p of this.places.values()) {
      const px = this.player.x - p.header.x, py = this.player.z - p.header.y;
      const [bx0, by0, bx1, by1] = p.header.bounds;
      for (const layer of ['grass', 'big'] as const) {
        const far = this.far(p, layer);
        if (far <= 0) continue;
        const size = CELL[layer];
        const reach = far + size;
        // Drop cells well past their reach.
        for (const [key, c] of p.cells) {
          if (c.layer !== layer) continue;
          if (cellDist(c.x0, c.y0, size, px, py) > reach + size) {
            p.cells.delete(key);
            this.dirty[layer] = true;
          }
        }
        for (let y0 = Math.floor(Math.max(by0 - 40, py - reach) / size) * size; y0 < Math.min(by1 + 40, py + reach); y0 += size)
          for (let x0 = Math.floor(Math.max(bx0 - 40, px - reach) / size) * size; x0 < Math.min(bx1 + 40, px + reach); x0 += size) {
            const key = `${layer}:${x0}:${y0}`;
            if (p.cells.has(key)) continue;
            const d = cellDist(x0, y0, size, px, py);
            if (d < far) todo.push({ p, key, layer, x0, y0, d: layer === 'grass' ? d * 0.25 : d });
          }
      }
    }
    todo.sort((a, b) => a.d - b.d);
    this.missing = Math.max(0, todo.length - (MAX_IN_FLIGHT - this.inFlight));
    for (const t of todo) {
      if (this.inFlight >= MAX_IN_FLIGHT) break;
      this.inFlight++;
      t.p.cells.set(t.key, { layer: t.layer, x0: t.x0, y0: t.y0, state: 'pending', data: new Map(), colliders: [] });
      this.worker.postMessage({ type: 'cell', id: t.p.header.id, key: t.key, layer: t.layer, x0: t.x0, y0: t.y0 } satisfies ScatterIn);
    }
  }

  private onCell(m: ScatterOut): void {
    this.inFlight--;
    this.buildMs.push(m.ms);
    if (this.buildMs.length > 30) this.buildMs.shift();
    const p = this.places.get(m.id);
    const c = p?.cells.get(m.key);
    if (!p || !c) return;
    c.state = 'ready';
    m.kinds.forEach((id, i) => {
      const d = m.data[i]!;
      if (!d.length) return;
      c.data.set(id, d);
      const k = p.kinds.find((q) => q.id === id);
      if (k?.collider)
        for (let j = 0; j < d.length; j += STRIDE) c.colliders.push(circleCollider(d[j]! + p.header.x, d[j + 1]! + p.header.y, k.collider * d[j + 4]!));
    });
    this.dirty[c.layer] = true;
  }

  private ensureMeshes(palette: string, k: ScatterKind): void {
    const key = `${palette}:${k.id}`;
    if (this.meshes.has(key)) return;
    const shape = placeholder(k.shape);
    const isGrass = k.layer === 'grass';
    const sway = isGrass ? (k.shape === 'tussock' ? 0.12 : 0.07) : k.shape === 'boulder' || k.shape === 'rubble' ? 0 : 0.18;
    const material = plantMaterial({ name: `plant:${k.id}`, ...(isGrass ? { fadeAt: k.far } : {}), keepNormals: isGrass || k.shape === 'flax', sway, side: isGrass || k.shape === 'palm' || k.shape === 'flax' || k.shape === 'cabbage' || k.shape === 'pandanus' ? THREE.DoubleSide : THREE.FrontSide });
    if (shape.flat) material.flatShading = true;
    const make = (g: THREE.BufferGeometry, lod: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, material, 64);
      m.name = `placeholder:${k.id}:lod${lod}`;
      m.userData['label'] = `${k.label} — placeholder`;
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = k.castShadow;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.onBeforeRender = (_r, scene) => vegetationUniforms.uCenter.value.set(this.player.x + scene.position.x, this.player.z + scene.position.z);
      this.group.add(m);
      return m;
    };
    this.meshes.set(key, { kind: k, lod0: make(shape.lod0, 0), lod1: shape.lod1 !== shape.lod0 || k.mid > k.near ? make(shape.lod1, 1) : null });
  }

  private ensureImpostors(palette: string, kinds: readonly ScatterKind[]): void {
    if (this.impostors.has(palette) || !this.renderer) return;
    const want = kinds.filter((k) => k.mid < k.far);
    const { texture, rects } = bakeAtlas(this.renderer, want);
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(quad, impostorMaterial(texture), 256);
    const cell = new THREE.InstancedBufferAttribute(new Float32Array(256 * 4), 4);
    const card = new THREE.InstancedBufferAttribute(new Float32Array(256 * 2), 2);
    quad.setAttribute('cell', cell);
    quad.setAttribute('card', card);
    mesh.name = `impostors:${palette}`;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.impostors.set(palette, { mesh, cell, card, rects });
  }

  /** Rebuild the instance buffers of one layer around the player. */
  private pack(layer: ScatterLayer): void {
    this.dirty[layer] = false;
    this.packedAt[layer] = { ...this.player };
    // Re-anchor near the player (both layers share the group, so only on the big pack).
    let reanchor = false;
    if (layer === 'big') {
      this.anchor.set(Math.round(this.player.x / 64) * 64, Math.round(this.player.z / 64) * 64);
      reanchor = this.group.position.x !== this.anchor.x || this.group.position.z !== this.anchor.y;
      if (reanchor) {
        this.group.position.set(this.anchor.x, 0, this.anchor.y);
        this.group.updateMatrixWorld(true);
      }
    }
    const ox = this.group.position.x, oz = this.group.position.z;
    const px = this.player.x, pz = this.player.z;
    // Collect per kind (and per palette for the impostors).
    const buckets = new Map<string, { m: KindMeshes; lod0: number[]; lod1: number[] }>();
    const cards = new Map<string, number[]>();
    for (const p of this.places.values()) {
      for (const c of p.cells.values()) {
        if (c.layer !== layer || c.state !== 'ready') continue;
        for (const [id, d] of c.data) {
          const key = `${p.palette}:${id}`;
          const m = this.meshes.get(key);
          if (!m) continue;
          let b = buckets.get(key);
          if (!b) buckets.set(key, (b = { m, lod0: [], lod1: [] }));
          const k = m.kind;
          const near = k.near * this.detailK, mid = k.mid * this.detailK, far = k.far * this.detailK;
          for (let j = 0; j < d.length; j += STRIDE) {
            const wx = d[j]! + p.header.x, wz = d[j + 1]! + p.header.y;
            const dist = Math.hypot(wx - px, wz - pz);
            if (dist > far) continue;
            const sink = sinkAt(dist);
            if (dist < near || !m.lod1) b.lod0.push(j, wx - ox, d[j + 2]! - sink, wz - oz, d[j + 3]!, d[j + 4]!, d[j + 5]!, d[j + 6]!, d[j + 7]!);
            else if (dist < mid) b.lod1.push(j, wx - ox, d[j + 2]! - sink, wz - oz, d[j + 3]!, d[j + 4]!, d[j + 5]!, d[j + 6]!, d[j + 7]!);
            else {
              let cl = cards.get(p.palette);
              if (!cl) cards.set(p.palette, (cl = []));
              // Shrink away over the last 15 % of the range rather than vanish.
              const keep = Math.min(1, (far - dist) / (far * 0.15));
              cl.push(wx - ox, d[j + 2]! - sink, wz - oz, d[j + 4]! * keep * keep * (3 - 2 * keep), d[j + 5]!, d[j + 6]!, d[j + 7]!, this.kindIndex(p.palette, id));
            }
          }
        }
      }
    }
    // Write the meshes of this layer (kinds with no instances left are emptied).
    for (const [key, m] of this.meshes) {
      if (m.kind.layer !== layer) continue;
      const b = buckets.get(key);
      writeInstances(m.lod0, b?.lod0 ?? []);
      if (m.lod1) writeInstances(m.lod1, b?.lod1 ?? []);
    }
    if (layer === 'big') for (const [palette, imp] of this.impostors) this.writeImpostors(palette, imp, cards.get(palette) ?? []);
    // The grass was stored relative to the old anchor: pack it again in the same frame.
    if (reanchor) this.pack('grass');
  }

  private readonly kindIds = new Map<string, string[]>();

  private kindIndex(palette: string, id: string): number {
    let list = this.kindIds.get(palette);
    if (!list) this.kindIds.set(palette, (list = (SCATTER[palette] ?? []).map((k) => k.id)));
    return list.indexOf(id);
  }

  private writeImpostors(palette: string, imp: Impostors, list: number[]): void {
    const n = list.length / 8;
    if (n > imp.mesh.instanceMatrix.count) {
      // Grow: a new mesh with room for twice as many.
      const cap = Math.max(n, imp.mesh.instanceMatrix.count * 2);
      const quad = imp.mesh.geometry;
      const cell = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      const card = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
      quad.setAttribute('cell', cell);
      quad.setAttribute('card', card);
      const mesh = new THREE.InstancedMesh(quad, imp.mesh.material, cap);
      mesh.name = imp.mesh.name;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.group.remove(imp.mesh);
      imp.mesh.dispose();
      this.group.add(mesh);
      imp.mesh = mesh;
      imp.cell = cell;
      imp.card = card;
    }
    const kinds = SCATTER[palette] ?? [];
    const e = imp.mesh.instanceMatrix.array as Float32Array;
    const colours = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const o = i * 8;
      const k = kinds[list[o + 7]!]!;
      const s = list[o + 3]!;
      e.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, list[o]!, list[o + 1]!, list[o + 2]!, 1], i * 16);
      const r = imp.rects.get(k.id) ?? [0, 0, 0, 0];
      (imp.cell.array as Float32Array).set(r, i * 4);
      const shape = placeholder(k.shape);
      (imp.card.array as Float32Array).set([shape.width, shape.height], i * 2);
      colours.set([list[o + 4]!, list[o + 5]!, list[o + 6]!], i * 3);
    }
    imp.mesh.count = n;
    imp.mesh.visible = n > 0;
    imp.mesh.instanceMatrix.needsUpdate = true;
    imp.mesh.instanceColor = new THREE.InstancedBufferAttribute(colours, 3);
    imp.cell.needsUpdate = true;
    imp.card.needsUpdate = true;
  }
}

/** Distance from a point to a square cell. */
function cellDist(x0: number, y0: number, size: number, px: number, py: number): number {
  return Math.hypot(Math.max(x0 - px, 0, px - (x0 + size)), Math.max(y0 - py, 0, py - (y0 + size)));
}

/** list: 9 numbers per instance (index, x, y, z, rotation, scale, r, g, b). */
function writeInstances(mesh: THREE.InstancedMesh, list: number[]): void {
  const n = list.length / 9;
  if (n > mesh.instanceMatrix.count) {
    const cap = Math.max(n, mesh.instanceMatrix.count * 2);
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  }
  if (!mesh.instanceColor) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3);
  const e = mesh.instanceMatrix.array as Float32Array;
  const c = mesh.instanceColor.array as Float32Array;
  for (let i = 0; i < n; i++) {
    const o = i * 9;
    const rot = list[o + 4]!, s = list[o + 5]!;
    const cs = Math.cos(rot) * s, sn = Math.sin(rot) * s;
    const b = i * 16;
    e[b] = cs; e[b + 1] = 0; e[b + 2] = -sn; e[b + 3] = 0;
    e[b + 4] = 0; e[b + 5] = s; e[b + 6] = 0; e[b + 7] = 0;
    e[b + 8] = sn; e[b + 9] = 0; e[b + 10] = cs; e[b + 11] = 0;
    e[b + 12] = list[o + 1]!; e[b + 13] = list[o + 2]!; e[b + 14] = list[o + 3]!; e[b + 15] = 1;
    c[i * 3] = list[o + 6]!;
    c[i * 3 + 1] = list[o + 7]!;
    c[i * 3 + 2] = list[o + 8]!;
  }
  mesh.count = n;
  mesh.visible = n > 0;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
}

/**
 * Bake each kind's full mesh, seen from the side, into one atlas (256 px cells), with soft
 * self-shading (the scene's light is applied at run time).
 */
function bakeAtlas(renderer: THREE.WebGLRenderer, kinds: readonly ScatterKind[]): { texture: THREE.Texture; rects: Map<string, [number, number, number, number]> } {
  const C = 256;
  const cols = Math.min(4, kinds.length);
  const rows = Math.ceil(kinds.length / cols);
  const W = cols * C, H = rows * C;
  const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: true });
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  const material = new THREE.ShaderMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vC; varying vec3 vN; varying float vY;
      void main() { vC = color; vN = normalize(normalMatrix * normal); vY = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying vec3 vN; varying float vY;
      void main() { float k = 0.78 + 0.22 * clamp(vN.y * 0.6 + vN.z * 0.4, -1.0, 1.0);
        gl_FragColor = vec4(vC * k, 1.0); }`,
  });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -50, 50);
  const prev = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, alpha: renderer.getClearAlpha(), colour: renderer.getClearColor(new THREE.Color()) };
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, true);
  renderer.autoClear = false;
  // A render target keeps its own viewport and scissor (the canvas's stay untouched).
  rt.scissorTest = true;
  const rects = new Map<string, [number, number, number, number]>();
  kinds.forEach((k, i) => {
    const s = placeholder(k.shape);
    const mesh = new THREE.Mesh(s.lod0, material);
    scene.clear();
    scene.add(mesh);
    const w = s.width, h = s.height;
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h;
    camera.bottom = 0;
    camera.updateProjectionMatrix();
    const pw = h >= w ? Math.round((C * w) / h) : C, ph = h >= w ? C : Math.round((C * h) / w);
    const cx = (i % cols) * C, cy = Math.floor(i / cols) * C;
    rt.viewport.set(cx, cy, pw, ph);
    rt.scissor.set(cx, cy, pw, ph);
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    rects.set(k.id, [cx / W, cy / H, pw / W, ph / H]);
  });
  renderer.autoClear = prev.autoClear;
  renderer.setClearColor(prev.colour, prev.alpha);
  renderer.setRenderTarget(prev.target);
  material.dispose();
  return { texture: rt.texture, rects };
}
