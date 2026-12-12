/**
 * Real-world geography helpers.
 *
 * All longitudes are stored and processed in 0–360 (east-positive). The route
 * crosses the antimeridian (Fiji/Tuvalu → Kiritimati), where -180/180 maths
 * produces 350° jumps; 0–360 keeps the whole Pacific contiguous.
 */
import { DEG } from '../core/math';

const EARTH_RADIUS_KM = 6371.0088;

/** Any longitude (e.g. -157.4) → [0, 360). */
export function toLon360(lon: number): number {
  const v = lon % 360;
  return v < 0 ? v + 360 : v;
}

/** [0, 360) → (-180, 180], for display only. */
export function toLon180(lon360: number): number {
  const v = toLon360(lon360);
  return v > 180 ? v - 360 : v;
}

/** Shortest signed eastward difference b − a in degrees, in (-180, 180]. */
export function deltaLon(a360: number, b360: number): number {
  let d = (toLon360(b360) - toLon360(a360)) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export interface LatLon {
  lat: number;
  lon360: number;
}

/** Great-circle distance in km (haversine). */
export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = deltaLon(a.lon360, b.lon360) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const kmToNauticalMiles = (km: number): number => km / 1.852;

/** Initial compass bearing from a to b in degrees [0, 360). */
export function initialBearing(a: LatLon, b: LatLon): number {
  const φ1 = a.lat * DEG;
  const φ2 = b.lat * DEG;
  const Δλ = deltaLon(a.lon360, b.lon360) * DEG;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return toLon360(Math.atan2(y, x) / DEG);
}

/** Format for UI, e.g. "1.87° N, 157.40° W". */
export function formatLatLon({ lat, lon360 }: LatLon): string {
  const lon = toLon180(lon360);
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
}

/**
 * Game-world heading convention, shared by boat, wind, camera and UI:
 * 0 = north (-z), increasing clockwise, so π/2 = east (+x).
 */
export const headingToVector = (heading: number): { x: number; z: number } => ({
  x: Math.sin(heading),
  z: -Math.cos(heading),
});

export const vectorToHeading = (x: number, z: number): number => Math.atan2(x, -z);
