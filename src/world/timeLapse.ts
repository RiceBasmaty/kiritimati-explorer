/**
 * Continuous time-lapse: how many game metres the boat covers per metre of
 * its physical travel. Near land it is 1 (the world is 1:1 and the sailing
 * feels real); in open water it grows with the distance to shore so the
 * ocean crossings between places take minutes, not days.
 *
 *   m(d) = min(cap, 1 + rate · max(0, d_km − start_km)²)
 *
 * d is the distance to the nearest land (public/world/shore.ppz, baked by
 * `npm run geo:layout`). Each place has its own curve (atolls start sooner
 * and ramp harder, since there is little to see from the water); the curves
 * are combined by taking the minimum over places, with each place's own
 * distance estimated as max(d, |p − anchor| − landRadius). The minimum of
 * continuous functions is continuous, so the boat never jumps.
 *
 * Slow zones (places.json `world.slowZones`) then adjust it locally: 'floor'
 * zones raise it (a long quiet harbour stretch), 'cap' zones hold it down
 * (1× at landmarks). Caps apply last, so landmarks always win.
 */
import type { Place } from '../data/places';

/** Upper bound of the multiplier far offshore. */
export const TIME_LAPSE_CAP = 1000;

/** Distance-to-land raster (world game metres). */
export class ShoreField {
  constructor(
    readonly x0: number,
    readonly z0: number,
    readonly cell: number,
    readonly w: number,
    readonly h: number,
    private readonly q: Uint8Array,
    readonly quantum: number,
  ) {}

  /** Parse an inflated shore.ppz ('PPW1' | u32 header length | JSON header | uint8 grid). */
  static parse(buffer: ArrayBuffer): ShoreField {
    const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
    if (magic !== 'PPW1') throw new Error('not a PPW1 shore file');
    const len = new DataView(buffer).getUint32(4, true);
    const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len))) as { kind: string; x0: number; z0: number; cell: number; w: number; h: number; quantum: number };
    if (h.kind !== 'shore') throw new Error(`unexpected kind ${h.kind}`);
    return new ShoreField(h.x0, h.z0, h.cell, h.w, h.h, new Uint8Array(buffer, 8 + len, h.w * h.h), h.quantum);
  }

  static async load(inflate: (b: ArrayBuffer) => Promise<ArrayBuffer>, signal?: AbortSignal): Promise<ShoreField> {
    const res = await fetch(`${import.meta.env.BASE_URL}world/shore.ppz`, signal ? { signal } : {});
    if (!res.ok) throw new Error(`shore.ppz: HTTP ${res.status}`);
    return ShoreField.parse(await inflate(await res.arrayBuffer()));
  }

  /** Bilinear distance to the nearest land in metres (outside the raster: the clip value). */
  distance(x: number, z: number): number {
    const fx = (x - this.x0) / this.cell;
    const fz = (z - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx > this.w - 1 || fz > this.h - 1) return 255 * this.quantum;
    const i = Math.min(this.w - 2, Math.floor(fx));
    const j = Math.min(this.h - 2, Math.floor(fz));
    const tx = fx - i, tz = fz - j;
    const q = this.q, w = this.w;
    const a = q[j * w + i]!, b = q[j * w + i + 1]!, c = q[(j + 1) * w + i]!, d = q[(j + 1) * w + i + 1]!;
    return ((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz) * this.quantum;
  }
}

/** A slow zone resolved to world game metres. */
export interface ResolvedSlowZone {
  id: string;
  x: number;
  z: number;
  radius: number;
  edge: number;
  rate: number;
  mode: 'cap' | 'floor';
}

interface Curve {
  x: number;
  z: number;
  landRadius: number;
  startM: number;
  rate: number;
}

/** The time-lapse curve: 1× within `startM`, then quadratic in kilometres. */
export function curve(dM: number, startM: number, rate: number, cap = TIME_LAPSE_CAP): number {
  const k = Math.max(0, dM - startM) / 1000;
  return Math.min(cap, 1 + rate * k * k);
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export class TimeLapse {
  private readonly curves: Curve[];
  readonly floors: ResolvedSlowZone[];
  readonly caps: ResolvedSlowZone[];

  /**
   * @param toWorld real lon360/lat of a place's slow zone → world game metres
   *   (the place's zone map; slow zones sit inside the 1:1 port zones).
   */
  constructor(
    private readonly shore: ShoreField,
    places: readonly Place[],
    toWorld: (placeId: string, lon: number, lat: number) => [number, number],
  ) {
    this.curves = places.map((p) => ({ x: p.pos[0], z: p.pos[1], landRadius: p.world.landRadiusM ?? 0, startM: p.world.timeLapse.startM, rate: p.world.timeLapse.rate }));
    const zones: ResolvedSlowZone[] = places.flatMap((p) =>
      p.world.slowZones.map((s) => {
        const [x, z] = toWorld(p.id, s.lonLat[0], s.lonLat[1]);
        return { id: `${p.id}:${s.id}`, x, z, radius: s.radiusM, edge: s.edgeM ?? 300, rate: s.rate, mode: s.mode ?? 'cap' };
      }),
    );
    this.floors = zones.filter((z) => z.mode === 'floor');
    this.caps = zones.filter((z) => z.mode === 'cap');
  }

  /** Distance to the nearest land (metres). */
  shoreDistance(x: number, z: number): number {
    return this.shore.distance(x, z);
  }

  /** Game metres travelled per metre of physical travel at (x, z). */
  at(x: number, z: number): number {
    const d = this.shore.distance(x, z);
    let m = TIME_LAPSE_CAP;
    for (const c of this.curves) {
      const dp = Math.max(d, Math.hypot(x - c.x, z - c.z) - c.landRadius);
      m = Math.min(m, curve(dp, c.startM, c.rate));
    }
    for (const s of this.floors) {
      const w = smooth(1 - (Math.hypot(x - s.x, z - s.z) - s.radius) / s.edge);
      if (w > 0 && m < s.rate) m += (s.rate - m) * w;
    }
    for (const s of this.caps) {
      const w = smooth(1 - (Math.hypot(x - s.x, z - s.z) - s.radius) / s.edge);
      if (w > 0 && m > s.rate) m += (s.rate - m) * w;
    }
    return m;
  }
}
