/**
 * World warp: game metres ↔ real lon/lat. Mirror of tools/geo/warp.py, reading the
 * `public/world/warp.bin` it writes (`npm run geo:layout`).
 *
 * Each place has an exact analytic zone map: 1:1 local metres around its anchor, or
 * (Grande Terre, Viti Levu) a similarity of scale `farScale` with a smooth 1:1 port
 * zone (`PortProfile`). Between zones the open ocean is a fold-free thin-plate field
 * sampled on a regular game grid (int16 residuals from an affine fit). The chart, HUD
 * position, sightings and the pipeline all go through this one mapping.
 *
 * Longitudes are 0–360 throughout. +x east, +z south.
 */
export const KY = 110574.0;
export const KX0 = 111320.0;
const DEG = Math.PI / 180;

export const kx = (lat: number): number => KX0 * Math.cos(lat * DEG);

/** Radial profile ρ(r) real → game metres for a 1:1 port zone inside a similarity of scale f (see warp.py). */
export class PortProfile {
  readonly debt: number;

  constructor(
    readonly f: number,
    readonly r1: number,
    readonly r2: number,
    readonly r3: number,
  ) {
    this.debt = (1 - f) * (r1 + 0.5 * (r2 - r1));
  }

  dRho(r: number): number {
    const t = Math.min(1, Math.max(0, (r - this.r1) / (this.r2 - this.r1)));
    const a = 1 - t * t * (3 - 2 * t);
    const L = this.r3 - this.r2;
    const u = Math.min(1, Math.max(0, (r - this.r2) / L));
    const b = (30 / L) * u * u * (1 - u) * (1 - u);
    return this.f + (1 - this.f) * a - this.debt * b;
  }

  rho(r: number): number {
    const { f, r1, r2, r3 } = this;
    const t = Math.min(1, Math.max(0, (r - r1) / (r2 - r1)));
    const intA = Math.min(r, r1) + (r2 - r1) * (t - (t ** 3 - t ** 4 / 2));
    const u = Math.min(1, Math.max(0, (r - r2) / (r3 - r2)));
    const intB = 30 * (u ** 3 / 3 - u ** 4 / 2 + u ** 5 / 5);
    return f * r + (1 - f) * intA - this.debt * intB;
  }

  inverse(rho: number): number {
    let lo = 0;
    let hi = Math.max(rho / this.f, rho) * 1.01 + 1;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + hi);
      if (this.rho(mid) < rho) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }
}

export interface ZoneHeader {
  id: string;
  lon0: number;
  lat0: number;
  gx: number;
  gz: number;
  farScale: number;
  port: [number, number, number] | null;
  /** Outer rings in game metres, flattened [x0, z0, x1, z1, …]. */
  polygon: number[][];
}

export class Zone {
  readonly id: string;
  readonly lon0: number;
  readonly lat0: number;
  readonly gx: number;
  readonly gz: number;
  readonly farScale: number;
  readonly port: PortProfile | null;
  readonly rings: Float64Array[];
  readonly bbox: [number, number, number, number];
  private readonly kx0: number;

  constructor(h: ZoneHeader) {
    this.id = h.id;
    this.lon0 = h.lon0;
    this.lat0 = h.lat0;
    this.gx = h.gx;
    this.gz = h.gz;
    this.farScale = h.farScale;
    this.port = h.port ? new PortProfile(h.farScale, ...h.port) : null;
    this.rings = h.polygon.map((r) => Float64Array.from(r));
    this.kx0 = kx(h.lat0);
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const r of this.rings)
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, r[i]!);
        x1 = Math.max(x1, r[i]!);
        z0 = Math.min(z0, r[i + 1]!);
        z1 = Math.max(z1, r[i + 1]!);
      }
    this.bbox = [x0, z0, x1, z1];
  }

  contains(x: number, z: number): boolean {
    const [x0, z0, x1, z1] = this.bbox;
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    let inside = false;
    for (const r of this.rings) {
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = r[2 * i]!;
        const zi = r[2 * i + 1]!;
        const xj = r[2 * j]!;
        const zj = r[2 * j + 1]!;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
    }
    return inside;
  }

  /** Real lon/lat → local metres east/north of the anchor. */
  toLocal(lon: number, lat: number): [number, number] {
    return [(lon - this.lon0) * this.kx0, (lat - this.lat0) * KY];
  }

  fromLocal(e: number, n: number): [number, number] {
    return [this.lon0 + e / this.kx0, this.lat0 + n / KY];
  }

  localToGame(e: number, n: number): [number, number] {
    if (!this.port) return [this.gx + this.farScale * e, this.gz - this.farScale * n];
    const r = Math.hypot(e, n);
    const k = r > 1e-9 ? this.port.rho(r) / r : 1;
    return [this.gx + k * e, this.gz - k * n];
  }

  gameToLocal(x: number, z: number): [number, number] {
    const dx = x - this.gx;
    const dn = this.gz - z;
    if (!this.port) return [dx / this.farScale, dn / this.farScale];
    const rho = Math.hypot(dx, dn);
    const k = rho > 1e-9 ? this.port.inverse(rho) / rho : 1;
    return [k * dx, k * dn];
  }

  realToGame(lon: number, lat: number): [number, number] {
    return this.localToGame(...this.toLocal(lon, lat));
  }

  gameToReal(x: number, z: number): [number, number] {
    return this.fromLocal(...this.gameToLocal(x, z));
  }

  /** Game metres per real metre at a game position (radial × tangential, geometric mean). */
  scaleAt(x: number, z: number): number {
    if (!this.port) return this.farScale;
    const [e, n] = this.gameToLocal(x, z);
    const r = Math.max(1e-6, Math.hypot(e, n));
    return Math.sqrt((this.port.rho(r) / r) * this.port.dRho(r));
  }
}

interface WarpHeader {
  format: number;
  kind: string;
  stretch: number;
  quantumDeg: number;
  grid: { x0: number; z0: number; step: number; nx: number; nz: number };
  affineLon: [number, number, number];
  affineLat: [number, number, number];
  zones: ZoneHeader[];
  arrays: { residualLon: [number, number]; residualLat: [number, number]; zoneIndex: [number, number] };
}

export class Warp {
  readonly zones: Zone[];
  readonly byId: Map<string, Zone>;
  readonly stretch: number;
  private readonly g: WarpHeader['grid'];
  private readonly lonR: Float64Array;
  private readonly latR: Float64Array;

  constructor(
    private readonly h: WarpHeader,
    rLon: Int16Array,
    rLat: Int16Array,
    /** Per grid node: 0 = free ocean, k + 1 = fixed to zones[k]'s exact map. */
    private readonly zoneIdx: Uint8Array,
  ) {
    this.zones = h.zones.map((z) => new Zone(z));
    this.byId = new Map(this.zones.map((z) => [z.id, z]));
    this.stretch = h.stretch;
    this.g = h.grid;
    const q = h.quantumDeg;
    this.lonR = Float64Array.from(rLon, (v) => v * q);
    this.latR = Float64Array.from(rLat, (v) => v * q);
  }

  static parse(buffer: ArrayBuffer): Warp {
    const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
    if (magic !== 'PPW1') throw new Error('not a PPW1 warp file');
    const len = new DataView(buffer).getUint32(4, true);
    const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, len))) as WarpHeader;
    if (h.kind !== 'warp' || h.format !== 2) throw new Error(`unsupported warp format ${h.format}`);
    const base = 8 + len;
    const [oLon, nLon] = h.arrays.residualLon;
    const [oLat, nLat] = h.arrays.residualLat;
    const [oZ, nZ] = h.arrays.zoneIndex;
    return new Warp(
      h,
      new Int16Array(buffer.slice(base + oLon, base + oLon + nLon * 2)),
      new Int16Array(buffer.slice(base + oLat, base + oLat + nLat * 2)),
      new Uint8Array(buffer.slice(base + oZ, base + oZ + nZ)),
    );
  }

  static async load(signal?: AbortSignal): Promise<Warp> {
    const res = await fetch(`${import.meta.env.BASE_URL}world/warp.bin`, signal ? { signal } : {});
    if (!res.ok) throw new Error(`warp.bin: HTTP ${res.status}`);
    return Warp.parse(await res.arrayBuffer());
  }

  get bounds(): [number, number, number, number] {
    const { x0, z0, step, nx, nz } = this.g;
    return [x0, z0, x0 + (nx - 1) * step, z0 + (nz - 1) * step];
  }

  /** The place whose zone polygon (land, reef, lagoon + 3 km) contains this point. */
  zoneAt(x: number, z: number): Zone | null {
    for (const zone of this.zones) if (zone.contains(x, z)) return zone;
    return null;
  }

  /**
   * The zone whose exact map applies here: all four nodes of the grid cell are fixed to it.
   * Everywhere else the bilinear field is used, so the mapping is continuous at zone edges
   * (the cell straddling an edge blends from 1:1 to ocean scale).
   */
  exactZoneAt(x: number, z: number): Zone | null {
    const { x0, z0, step, nx, nz } = this.g;
    const i = Math.floor((x - x0) / step);
    const j = Math.floor((z - z0) / step);
    if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return null;
    const k = j * nx + i;
    const a = this.zoneIdx[k]!;
    if (a === 0 || this.zoneIdx[k + 1] !== a || this.zoneIdx[k + nx] !== a || this.zoneIdx[k + nx + 1] !== a) return null;
    return this.zones[a - 1]!;
  }

  /** Ocean field (valid everywhere on the grid, exact only outside zones, where zones override it). */
  fieldToReal(x: number, z: number): [number, number] {
    const { x0, z0, step, nx, nz } = this.g;
    const fx = Math.min(nx - 1.000001, Math.max(0, (x - x0) / step));
    const fz = Math.min(nz - 1.000001, Math.max(0, (z - z0) / step));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * nx + i;
    const bl = (a: Float64Array): number => {
      const v00 = a[k]!;
      const v10 = a[k + 1]!;
      const v01 = a[k + nx]!;
      const v11 = a[k + nx + 1]!;
      return v00 + (v10 - v00) * tx + (v01 - v00) * tz + (v00 - v10 - v01 + v11) * tx * tz;
    };
    const aL = this.h.affineLon;
    const aT = this.h.affineLat;
    return [aL[0] * x + aL[1] * z + aL[2] + bl(this.lonR), aT[0] * x + aT[1] * z + aT[2] + bl(this.latR)];
  }

  /** Game metres → real lon (0–360) / lat. */
  gameToReal(x: number, z: number): [number, number] {
    const zone = this.exactZoneAt(x, z);
    return zone ? zone.gameToReal(x, z) : this.fieldToReal(x, z);
  }

  /** Real lon (0–360) / lat → game metres. */
  realToGame(lon: number, lat: number): [number, number] {
    for (const zone of this.zones) {
      const [x, z] = zone.realToGame(lon, lat);
      if (this.exactZoneAt(x, z) === zone) return [x, z];
    }
    return this.invertField(lon, lat);
  }

  /** Newton on the field from the affine guess, then from the nearest grid node if that stalls. */
  private invertField(lon: number, lat: number): [number, number] {
    const kxl = kx(lat);
    const tryFrom = (x: number, z: number): [number, number, number] => {
      for (let it = 0; it < 30; it++) {
        const [l0, a0] = this.fieldToReal(x, z);
        const ex = (l0 - lon) * kxl;
        const ez = (a0 - lat) * KY;
        const err = Math.hypot(ex, ez);
        if (err < 0.05) return [x, z, err];
        const h = Math.max(1, this.g.step * 0.01);
        const [l1, a1] = this.fieldToReal(x + h, z);
        const [l2, a2] = this.fieldToReal(x, z + h);
        const j11 = ((l1 - l0) * kxl) / h;
        const j21 = ((a1 - a0) * KY) / h;
        const j12 = ((l2 - l0) * kxl) / h;
        const j22 = ((a2 - a0) * KY) / h;
        const det = j11 * j22 - j12 * j21;
        if (Math.abs(det) < 1e-12) break;
        let dx = (j22 * ex - j12 * ez) / det;
        let dz = (-j21 * ex + j11 * ez) / det;
        const s = Math.hypot(dx, dz);
        const lim = this.g.step * 4;
        if (s > lim) {
          dx *= lim / s;
          dz *= lim / s;
        }
        x -= dx;
        z -= dz;
      }
      const [l0, a0] = this.fieldToReal(x, z);
      return [x, z, Math.hypot((l0 - lon) * kxl, (a0 - lat) * KY)];
    };
    const aL = this.h.affineLon;
    const aT = this.h.affineLat;
    const det = aL[0] * aT[1] - aL[1] * aT[0];
    const rx = lon - aL[2];
    const rz = lat - aT[2];
    const guess = tryFrom((aT[1] * rx - aL[1] * rz) / det, (-aT[0] * rx + aL[0] * rz) / det);
    if (guess[2] < 1) return [guess[0], guess[1]];
    // Fallback: nearest node in real space.
    const { x0, z0, step, nx, nz } = this.g;
    let best = Infinity;
    let bx = 0;
    let bz = 0;
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        const k = j * nx + i;
        const l = aL[0] * x + aL[1] * z + aL[2] + this.lonR[k]!;
        const a = aT[0] * x + aT[1] * z + aT[2] + this.latR[k]!;
        const d = ((l - lon) * kxl) ** 2 + ((a - lat) * KY) ** 2;
        if (d < best) {
          best = d;
          bx = x;
          bz = z;
        }
      }
    const r = tryFrom(bx, bz);
    return [r[0], r[1]];
  }

  /** Game metres per real metre at a game position (zones exact; ocean from the field's Jacobian). */
  scaleAt(x: number, z: number): number {
    const zone = this.exactZoneAt(x, z);
    if (zone) return zone.scaleAt(x, z);
    const h = this.g.step * 0.5;
    const [l0, a0] = this.fieldToReal(x, z);
    const [l1, a1] = this.fieldToReal(x + h, z);
    const [l2, a2] = this.fieldToReal(x, z + h);
    const k = kx(a0);
    const det = Math.abs(((l1 - l0) * k * (a2 - a0) * KY - (l2 - l0) * k * (a1 - a0) * KY) / (h * h));
    return 1 / Math.sqrt(Math.max(det, 1e-12));
  }
}
