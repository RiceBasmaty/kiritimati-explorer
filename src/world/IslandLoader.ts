/**
 * Streams islands in and out by distance.
 *
 * Each place may have a custom module at `src/islands/<id>.ts`, discovered
 * automatically with `import.meta.glob` and code-split by Vite, so it is only
 * downloaded when the boat approaches. Places with baked geodata but no
 * module are built generically from `public/world/<id>.bin`; places with
 * neither get the placeholder cay. Adding a place never requires engine changes.
 */
import type * as THREE from 'three';
import type { Place } from '../data/places';
import { buildPlaceholder } from '../islands/placeholder';
import { buildFromBakedData } from '../islands/real';
import type { IslandInstance, IslandModule, Region, Trigger } from '../islands/types';
import type { Collider } from './colliders';

const modules = import.meta.glob<IslandModule>([
  '../islands/*.ts',
  '!../islands/types.ts',
  '!../islands/placeholder.ts',
  '!../islands/dispose.ts',
  '!../islands/real.ts',
  '!../islands/vegetation.ts',
  '!../islands/buildings.ts',
  '!../islands/landmarks.ts',
  '!../islands/*.test.ts',
]);

function moduleFor(id: string): (() => Promise<IslandModule>) | undefined {
  return modules[`../islands/${id}.ts`];
}

type Slot =
  | { status: 'loading'; token: number }
  | { status: 'loaded'; instance: IslandInstance }
  | { status: 'failed' };

export interface IslandLoaderOptions {
  loadRadius: number;
  unloadRadius: number;
  heightAt: (x: number, z: number) => number;
  /** Extent of a place around its position (from the chart index); load/unload distances are measured from it. */
  radiusOf?: (id: string) => number;
  onChange?: () => void;
}

export class IslandLoader {
  private readonly slots = new Map<string, Slot>();
  private readonly pending = new Set<Promise<unknown>>();
  private token = 0;
  /** Flattened views, rebuilt only when the loaded set changes. */
  colliders: Collider[] = [];
  sheltered: Region[] = [];
  triggers: Trigger[] = [];

  constructor(
    private readonly scene: THREE.Object3D,
    private readonly places: readonly Place[],
    private readonly opts: IslandLoaderOptions,
  ) {}

  /** Load a place right now (used for the starting island). */
  async ensure(place: Place): Promise<IslandInstance | null> {
    const slot = this.slots.get(place.id);
    if (slot?.status === 'loaded') return slot.instance;
    return this.load(place);
  }

  get(id: string): IslandInstance | null {
    const slot = this.slots.get(id);
    return slot?.status === 'loaded' ? slot.instance : null;
  }

  update(dt: number, time: number, x: number, z: number): void {
    for (const place of this.places) {
      const d = Math.hypot(place.pos[0] - x, place.pos[1] - z) - (this.opts.radiusOf?.(place.id) ?? 0);
      const slot = this.slots.get(place.id);
      if (!slot && d < this.opts.loadRadius) {
        const p = this.load(place);
        this.pending.add(p);
        void p.finally(() => this.pending.delete(p));
      }
      else if (slot && d > this.opts.unloadRadius) this.unload(place.id);
    }
    let dirty = false;
    for (const slot of this.slots.values()) {
      if (slot.status !== 'loaded') continue;
      slot.instance.update?.(dt, time, x, z);
      const st = slot.instance.streamer;
      if (st?.dirty) {
        st.dirty = false;
        dirty = true;
      }
    }
    if (dirty) this.opts.onChange?.();
  }

  private async load(place: Place): Promise<IslandInstance | null> {
    const token = ++this.token;
    this.slots.set(place.id, { status: 'loading', token });
    try {
      const loader = moduleFor(place.id);
      const builder = loader ? (await loader()).build : place.geo ? buildFromBakedData : buildPlaceholder;
      const instance = await builder({
        place,
        originX: place.pos[0],
        originZ: place.pos[1],
        heightAt: this.opts.heightAt,
      });
      const current = this.slots.get(place.id);
      // Unloaded (or reloaded) while we were awaiting: discard this result.
      if (current?.status !== 'loading' || current.token !== token) {
        instance.dispose();
        return null;
      }
      this.scene.add(instance.group);
      this.slots.set(place.id, { status: 'loaded', instance });
      this.rebuildViews();
      return instance;
    } catch (err) {
      console.error(`[islands] failed to load "${place.id}"`, err);
      this.slots.set(place.id, { status: 'failed' });
      return null;
    }
  }

  private unload(id: string): void {
    const slot = this.slots.get(id);
    this.slots.delete(id);
    if (slot?.status === 'loaded') {
      slot.instance.dispose();
      this.rebuildViews();
    }
  }

  private rebuildViews(): void {
    const loaded = [...this.slots.values()].flatMap((s) => (s.status === 'loaded' ? [s.instance] : []));
    this.colliders = loaded.flatMap((i) => i.colliders);
    this.sheltered = loaded.flatMap((i) => i.sheltered);
    this.triggers = loaded.flatMap((i) => i.triggers ?? []);
    this.opts.onChange?.();
  }

  /** Resolves once every in-flight island load has finished. */
  async settled(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** Highest terrain height among loaded places at a world position (undefined over open sea). */
  groundAt(x: number, z: number): number | undefined {
    let h: number | undefined;
    for (const s of this.slots.values()) {
      if (s.status !== 'loaded' || !s.instance.groundAt) continue;
      const v = s.instance.groundAt(x, z);
      if (v !== undefined && (h === undefined || v > h)) h = v;
    }
    return h;
  }

  /** Ground-vehicle obstacles of every loaded place near a world position. */
  obstaclesNear(x: number, z: number, r: number): Collider[] {
    const out: Collider[] = [];
    for (const s of this.slots.values()) if (s.status === 'loaded') s.instance.obstaclesNear?.(x, z, r, out);
    return out;
  }

  /** True on a mapped road of any loaded place. */
  onRoad(x: number, z: number): boolean {
    for (const s of this.slots.values()) if (s.status === 'loaded' && s.instance.onRoad?.(x, z)) return true;
    return false;
  }

  roadDirection(x: number, z: number): number | null {
    for (const s of this.slots.values()) {
      if (s.status !== 'loaded') continue;
      const d = s.instance.roadDirection?.(x, z);
      if (d !== undefined && d !== null) return d;
    }
    return null;
  }

  /** World centres of loaded islands (for birds and other ambient life). */
  loadedCentres(): Array<{ x: number; z: number }> {
    return this.places.filter((p) => this.slots.get(p.id)?.status === 'loaded').map((p) => ({ x: p.pos[0], z: p.pos[1] }));
  }

  /** Streaming stats per loaded place (debug panel, performance report). */
  tileStats(): Record<string, { L0: number; L1: number; detail: number; bytes: number }> {
    const out: Record<string, { L0: number; L1: number; detail: number; bytes: number }> = {};
    for (const [id, s] of this.slots) if (s.status === 'loaded' && s.instance.streamer) out[id] = s.instance.streamer.stats();
    return out;
  }

  loadedIds(): string[] {
    return [...this.slots.entries()].filter(([, s]) => s.status === 'loaded').map(([id]) => id);
  }

  dispose(): void {
    for (const id of [...this.slots.keys()]) this.unload(id);
  }
}
