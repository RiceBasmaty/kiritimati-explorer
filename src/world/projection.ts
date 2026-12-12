/**
 * Place-local projection, lon/lat → island-local game units. Exact mirror of
 * tools/geo/projection.py; `projection.test.ts` checks both agree using the
 * fixtures baked into every island file.
 *
 * Local equirectangular metres around the anchor, then a radial lens: true
 * scale inside the walkable zone (`r0`), smooth exponential compression
 * beyond it, with the outer radius allowed to vary by bearing (tabulated per
 * degree). Longitudes are 0–360 throughout.
 */
export interface ProjectionParams {
  lon0: number;
  lat0: number;
  /** Game units per metre inside r0. */
  scale: number;
  r0: number;
  rext: number;
  /** 361 entries (per degree of bearing, last = first). Absent: no lens. */
  rmax?: number[];
  k?: number[];
}

const EARTH_R = 6371008.8;
const DEG = Math.PI / 180;

export class Projection {
  private readonly cosLat: number;

  constructor(readonly p: ProjectionParams) {
    this.cosLat = Math.cos(p.lat0 * DEG);
  }

  get lens(): boolean {
    return !!this.p.k;
  }

  private params(x: number, z: number): { k: number; rm: number } {
    const { k, rmax } = this.p;
    if (!k || !rmax) return { k: 0, rm: Infinity };
    let bearing = (Math.atan2(x, -z) / DEG) % 360;
    if (bearing < 0) bearing += 360;
    const i = Math.floor(bearing);
    const t = bearing - i;
    return { k: k[i]! + (k[i + 1]! - k[i]!) * t, rm: rmax[i]! + (rmax[i + 1]! - rmax[i]!) * t };
  }

  private radial(r: number, k: number, rm: number): number {
    const { scale, r0, rext } = this.p;
    if (r <= r0 || k <= 1e-9) return r * scale;
    const a = rm - scale * r0;
    const t = (r - r0) / (rext - r0);
    return scale * r0 + (a * (1 - Math.exp(-k * t))) / (1 - Math.exp(-k));
  }

  /** Metres east/south of the anchor. */
  toMetres(lon360: number, lat: number): [number, number] {
    return [(lon360 - this.p.lon0) * DEG * this.cosLat * EARTH_R, -(lat - this.p.lat0) * DEG * EARTH_R];
  }

  /** lon (0–360) / lat → island-local game x/z. */
  toGame(lon360: number, lat: number): [number, number] {
    const [x, z] = this.toMetres(lon360, lat);
    const r = Math.hypot(x, z);
    if (r < 1e-9) return [0, 0];
    const { k, rm } = this.params(x, z);
    const f = this.radial(r, k, rm) / r;
    return [x * f, z * f];
  }

  /** Game units per real metre at a lon/lat (tangential): for sizing landmarks and buildings. */
  scaleAt(lon360: number, lat: number): number {
    const [x, z] = this.toMetres(lon360, lat);
    const r = Math.hypot(x, z);
    if (r < 1e-9) return this.p.scale;
    const { k, rm } = this.params(x, z);
    return this.radial(r, k, rm) / r;
  }

  /** Island-local game x/z → lon (0–360) / lat. */
  toLonLat(gx: number, gz: number): [number, number] {
    const { scale, r0, rext } = this.p;
    const g = Math.hypot(gx, gz);
    let r: number;
    const { k, rm } = this.params(gx, gz);
    if (g <= scale * r0 || k <= 1e-9) r = g / scale;
    else {
      const a = rm - scale * r0;
      const arg = Math.max(1e-12, 1 - ((g - scale * r0) * (1 - Math.exp(-k))) / a);
      r = r0 + (-Math.log(arg) / k) * (rext - r0);
    }
    const f = g > 1e-9 ? r / g : 1 / scale;
    const x = gx * f;
    const z = gz * f;
    return [this.p.lon0 + x / (EARTH_R * this.cosLat) / DEG, this.p.lat0 - z / EARTH_R / DEG];
  }
}
