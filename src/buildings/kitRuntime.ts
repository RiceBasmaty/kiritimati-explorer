/**
 * Runtime for building kits (src/vendor/<region>): loading with progress,
 * a streamed city per place, and the per-frame level-of-detail update.
 *
 * The kit file itself is used unchanged. It decides what to draw from the
 * camera, assuming everything sits in one unshifted frame. The game renders
 * with a floating origin and builds each city inside a place's local frame,
 * so `updateKits` hands every kit group a proxy camera expressed in that
 * group's own frame.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { KitBuilding, KitLodGroup, SydneyKit } from '../vendor/sydney/sydney-kit';
import { globalUniforms } from '../style/materials';
import type { BuildingRecord } from '../world/placeData';
import { layoutCity, type KitLayoutOptions } from './kitLayout';

export type Progress = (loaded: number, total: number, label: string) => void;

/** Shared with the kit's leaf shading; Game copies its sun into these every frame. */
export const kitUniforms = {
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  sunColour: { value: new THREE.Color(1, 1, 1) },
};

const BASE = `${import.meta.env.BASE_URL}kits/au/`;
export const SYDNEY_FILES = {
  city: `${BASE}Sydney_City_Kit.glb`,
  landmarks: `${BASE}Sydney_Landmarks.glb`,
  opera: `${BASE}Sydney_Opera_House_Game.glb`,
};

/** Download files with byte progress into three.js's file cache, so the loaders that follow read them from memory. */
async function prefetch(urls: string[], onProgress?: Progress): Promise<void> {
  const loaded = new Map<string, number>();
  const totals = new Map<string, number>();
  const report = (): void => {
    let l = 0, t = 0;
    for (const u of urls) {
      l += loaded.get(u) ?? 0;
      t += totals.get(u) ?? 0;
    }
    onProgress?.(l, t, 'Sydney');
  };
  await Promise.all(
    urls.map(async (url) => {
      if (THREE.Cache.get(url)) return;
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
      totals.set(url, Number(res.headers.get('content-length')) || 0);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        n += value.length;
        loaded.set(url, n);
        if (!totals.get(url)) totals.set(url, n);
        report();
      }
      const buf = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) {
        buf.set(c, o);
        o += c.length;
      }
      THREE.Cache.add(url, buf.buffer);
    }),
  );
}

/** Run `fn` with three.js's file cache on, so loaders started inside it read prefetched files. */
function withCache<T>(fn: () => T): T {
  const was = THREE.Cache.enabled;
  THREE.Cache.enabled = true;
  try {
    return fn();
  } finally {
    THREE.Cache.enabled = was;
  }
}

let sydney: Promise<SydneyKit> | null = null;

/** The Sydney kit (code and models), loaded once on first use. */
export function loadSydneyKit(onProgress?: Progress): Promise<SydneyKit> {
  sydney ??= (async () => {
    const [{ createSydneyKit }] = await Promise.all([import('../vendor/sydney/sydney-kit.js'), prefetch([SYDNEY_FILES.city, SYDNEY_FILES.landmarks, SYDNEY_FILES.opera], onProgress)]);
    const kit = await withCache(() =>
      createSydneyKit({
        modelUrl: [SYDNEY_FILES.city, SYDNEY_FILES.landmarks],
        time: globalUniforms.uTime,
        sunDir: kitUniforms.sunDir,
        sunColour: kitUniforms.sunColour,
      }),
    );
    THREE.Cache.remove(SYDNEY_FILES.city);
    THREE.Cache.remove(SYDNEY_FILES.landmarks);
    return kit;
  })();
  sydney.catch(() => (sydney = null));
  return sydney;
}

/**
 * The kit's Opera House model, with plain vertex-colour materials in place of
 * the example scene's (which also bring their own sky and haze). The sample
 * ferry and sailboats in the file are left out.
 */
export async function loadKitOperaHouse(): Promise<THREE.Group> {
  const gltf = await withCache(() => new GLTFLoader().loadAsync(SYDNEY_FILES.opera));
  THREE.Cache.remove(SYDNEY_FILES.opera);
  const body = new THREE.MeshLambertMaterial({ vertexColors: true });
  const glow = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: new THREE.Color('#ffd9b0'), emissiveIntensity: 0.12 });
  const sail = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, color: '#dde3ec' });
  const pick: Record<string, THREE.Material> = { Body: body, Glow: glow, Sail: sail };
  const root = gltf.scene;
  for (const name of ['Ferry', 'Sailboat_Teal', 'Sailboat_Red']) root.getObjectByName(name)?.removeFromParent();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.Material;
    o.material = pick[m.name] ?? body;
    o.castShadow = m.name !== 'Glow';
    o.receiveShadow = true;
  });
  return root;
}

// ---------------------------------------------------------------------------
// Per-frame level of detail
// ---------------------------------------------------------------------------

const live = new Set<KitLodGroup>();
const proxy = new THREE.PerspectiveCamera();
const inv = new THREE.Matrix4();

/** Register a kit group whose `userData.update(camera)` runs every frame while it is in the scene. */
export function trackKit(g: KitLodGroup): () => void {
  live.add(g);
  return () => live.delete(g);
}

/**
 * Update every live kit group for `camera` (world frame, before the floating
 * origin shift). The proxy camera has a slightly wider view, so buildings at
 * the edge of the screen do not pop.
 */
export function updateKits(camera: THREE.PerspectiveCamera): number {
  let changed = 0;
  if (!live.size) return 0;
  camera.updateMatrixWorld();
  proxy.fov = Math.min(150, camera.fov + 14);
  proxy.aspect = camera.aspect;
  proxy.near = camera.near;
  proxy.far = camera.far;
  proxy.updateProjectionMatrix();
  for (const g of live) {
    if (!g.parent) continue;
    g.updateWorldMatrix(true, false);
    inv.copy(g.matrixWorld).invert();
    proxy.matrixWorld.multiplyMatrices(inv, camera.matrixWorld);
    proxy.matrixWorldInverse.copy(proxy.matrixWorld).invert();
    proxy.position.setFromMatrixPosition(proxy.matrixWorld);
    if (g.userData.update(proxy)) changed++;
  }
  return changed;
}

// ---------------------------------------------------------------------------
// A streamed city
// ---------------------------------------------------------------------------

/** Kit LOD reach is in kit units (24–60); this turns it into metres. */
const DETAIL_DESKTOP = 11;
const DETAIL_MOBILE = 8;

/**
 * One kit city per place, rebuilt (debounced) when the set of tiles with
 * building detail changes. Each kit part is one instanced mesh for the whole
 * place, so draw calls follow the number of part types, not buildings.
 */
export class KitCity {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, KitBuilding[]>();
  private city: KitLodGroup | null = null;
  private untrack: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** Layout lines currently built. */
  count = 0;

  constructor(
    private readonly kit: SydneyKit,
    private readonly opts: KitLayoutOptions & { mobile?: boolean },
  ) {
    this.group.name = 'kit-city';
  }

  add(key: string, recs: readonly BuildingRecord[]): void {
    this.tiles.set(key, layoutCity(recs, this.opts));
    this.schedule();
  }

  remove(key: string): void {
    if (this.tiles.delete(key)) this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    // The first build is immediate-ish; later ones wait for a batch of tile changes.
    this.timer = setTimeout(() => this.rebuild(), this.city ? 400 : 30);
  }

  private rebuild(): void {
    this.timer = null;
    if (this.disposed) return;
    this.drop();
    const layout = [...this.tiles.values()].flat();
    this.count = layout.length;
    if (!layout.length) return;
    const city = this.kit.city(layout, { detail: this.opts.mobile ? DETAIL_MOBILE : DETAIL_DESKTOP });
    // Island disposal must not free the kit's shared part geometry; `drop` frees what is ours.
    for (const m of city.children) m.userData['sharedGeometry'] = true;
    this.city = city;
    this.group.add(city);
    this.untrack = trackKit(city);
  }

  private drop(): void {
    this.untrack?.();
    this.untrack = null;
    if (!this.city) return;
    for (const m of this.city.children) {
      if (!(m instanceof THREE.InstancedMesh)) continue;
      // Free this city's instance buffers only; the kit's part geometry is shared.
      const g = m.geometry as THREE.BufferGeometry;
      for (const k of Object.keys(g.attributes)) {
        if (!(g.attributes[k] instanceof THREE.InterleavedBufferAttribute)) g.deleteAttribute(k);
      }
      g.setIndex(null);
      g.dispose();
      m.dispose();
    }
    this.city.removeFromParent();
    this.city = null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.drop();
    this.group.removeFromParent();
  }
}
