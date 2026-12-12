/**
 * Approximate world ↔ lat/long mapping for the navigation chart.
 *
 * Fallback used until public/world/warp.bin has loaded (then the exact
 * runtime warp takes over, see warpGeo): the least-squares affine fit of
 * every place's world position to its real lon/lat. Near each island the fit is within a few tenths of a
 * degree; it is a schematic chart, not survey data.
 */
import type { Warp } from '../geo/warp';
import type { LatLon } from './geo';

/** World game metres ↔ real lon/lat, as the chart and HUD need it. */
export interface GeoMap {
  toLonLat(x: number, z: number): LatLon;
  toWorld(lon360: number, lat: number): [number, number];
}

/** The runtime warp (exact in every place's zone, a smooth field over the ocean) as a GeoMap. */
export function warpGeo(w: Warp): GeoMap {
  return {
    toLonLat(x, z) {
      const [lon360, lat] = w.gameToReal(x, z);
      return { lon360, lat };
    },
    toWorld: (lon360, lat) => w.realToGame(lon360, lat),
  };
}

export interface Anchor {
  x: number;
  z: number;
  lon360: number;
  lat: number;
}

export class ChartGeo implements GeoMap {
  /** lon = a0·x + a1·z + a2, lat = b0·x + b1·z + b2 */
  private readonly a: [number, number, number];
  private readonly b: [number, number, number];
  private readonly inv: [number, number, number, number];
  private readonly res: Array<{ x: number; z: number; lon: number; lat: number }>;

  constructor(
    anchors: readonly Anchor[],
    /** Distance (world units) over which the residual correction fades out away from places. */
    private readonly fade = 900,
  ) {
    if (anchors.length < 3) throw new Error('ChartGeo needs at least three anchors');
    // North-up by convention: longitude from x only, latitude from z only, so far
    // from places the graticule is square to the screen; residuals bend it locally.
    this.a = fit1(anchors, (p) => p.x, (p) => p.lon360, 0);
    this.b = fit1(anchors, (p) => p.z, (p) => p.lat, 1);
    const det = this.a[0] * this.b[1] - this.a[1] * this.b[0];
    if (Math.abs(det) < 1e-12) throw new Error('ChartGeo anchors are collinear');
    this.inv = [this.b[1] / det, -this.a[1] / det, -this.b[0] / det, this.a[0] / det];
    this.res = anchors.map((p) => {
      const g = this.affine(p.x, p.z);
      return { x: p.x, z: p.z, lon: p.lon360 - g.lon360, lat: p.lat - g.lat };
    });
  }

  private affine(x: number, z: number): LatLon {
    return { lon360: this.a[0] * x + this.a[1] * z + this.a[2], lat: this.b[0] * x + this.b[1] * z + this.b[2] };
  }

  toLonLat(x: number, z: number): LatLon {
    const g = this.affine(x, z);
    // Shepard (1/d²) blend of residuals: exact and continuous at every place. A
    // zero-residual background weight fades the correction out far from all of them.
    let wsum = 1 / (this.fade * this.fade);
    let lon = 0;
    let lat = 0;
    for (const r of this.res) {
      const d2 = (x - r.x) ** 2 + (z - r.z) ** 2;
      if (d2 < 1e-12) return { lon360: g.lon360 + r.lon, lat: g.lat + r.lat };
      const w = 1 / d2;
      wsum += w;
      lon += w * r.lon;
      lat += w * r.lat;
    }
    return { lon360: g.lon360 + lon / wsum, lat: g.lat + lat / wsum };
  }

  /** Inverse of toLonLat (Newton iterations from the affine guess). */
  toWorld(lon360: number, lat: number): [number, number] {
    const u = lon360 - this.a[2];
    const v = lat - this.b[2];
    let x = this.inv[0] * u + this.inv[1] * v;
    let z = this.inv[2] * u + this.inv[3] * v;
    const h = 0.5;
    for (let i = 0; i < 12; i++) {
      const p = this.toLonLat(x, z);
      const fu = p.lon360 - lon360;
      const fv = p.lat - lat;
      if (Math.abs(fu) + Math.abs(fv) < 1e-9) break;
      const px = this.toLonLat(x + h, z);
      const pz = this.toLonLat(x, z + h);
      const j00 = (px.lon360 - p.lon360) / h, j01 = (pz.lon360 - p.lon360) / h;
      const j10 = (px.lat - p.lat) / h, j11 = (pz.lat - p.lat) / h;
      const det = j00 * j11 - j01 * j10;
      if (Math.abs(det) < 1e-14) break;
      x -= (j11 * fu - j01 * fv) / det;
      z -= (-j10 * fu + j00 * fv) / det;
    }
    return [x, z];
  }
}

/** 1-D least squares f ≈ k·u + c, returned in the [x, z, const] coefficient layout. */
function fit1(pts: readonly Anchor[], u: (p: Anchor) => number, f: (p: Anchor) => number, axis: 0 | 1): [number, number, number] {
  const n = pts.length;
  const mu = pts.reduce((a, p) => a + u(p), 0) / n;
  const mf = pts.reduce((a, p) => a + f(p), 0) / n;
  let num = 0, den = 0;
  for (const p of pts) {
    num += (u(p) - mu) * (f(p) - mf);
    den += (u(p) - mu) ** 2;
  }
  const k = num / den;
  return axis === 0 ? [k, 0, mf - k * mu] : [0, k, mf - k * mu];
}
