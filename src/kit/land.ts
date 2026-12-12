/**
 * Land masses from coastline polygons. The same polygon feeds the collider,
 * so what you see is exactly what you bump into.
 */
import * as THREE from 'three';
import type { PaletteKey } from './palette';
import { flatMaterial } from './materials';

export type Polygon = ReadonlyArray<readonly [number, number]>;

export interface LandOptions {
  /** Height of the land surface above sea level. */
  height?: number;
  top?: PaletteKey;
  side?: PaletteKey;
}

/** Extruded flat land: cap = top material, walls = side material. Extends 3 m below water. */
export function landMesh(points: Polygon, opts: LandOptions = {}): THREE.Mesh {
  const height = opts.height ?? 3;
  const below = 3;
  // Shape lives in the XY plane; after rotateX(-90°), shape y maps to world -z.
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height + below, bevelEnabled: false, steps: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -below, 0);
  const mesh = new THREE.Mesh(geo, [flatMaterial(opts.top ?? 'grass'), flatMaterial(opts.side ?? 'sandstone')]);
  mesh.name = 'land';
  return mesh;
}

/** Rotate polygon points about the origin by a compass angle (clockwise, radians). */
export function rotatePolygon(points: Polygon, angle: number): Array<[number, number]> {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map(([x, z]) => [x * c - z * s, x * s + z * c]);
}

/** Even-odd point-in-polygon test, useful for scattering props on land. */
export function insidePolygon(x: number, z: number, pts: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]!;
    const [xj, zj] = pts[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
