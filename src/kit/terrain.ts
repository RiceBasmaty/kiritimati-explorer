/**
 * Heightfield terrain. An island describes its shape as a height function
 * h(x, z) (sea level = 0); this builds a flat-shaded, vertex-coloured mesh with
 * beach, grass and rock coloured by height and slope. Triangles deep under
 * water are dropped (never visible), but the shallow seabed is kept so the
 * seabed map can tint the water above it.
 */
import * as THREE from 'three';
import { noise1D } from '../core/math';
import { stylisedMaterial } from '../style/materials';
import { color, shade } from '../style/palette';

export const SEABED_LAYER = 1;

export type HeightFn = (x: number, z: number) => number;

export interface TerrainOptions {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Grid spacing in world units. */
  step: number;
  height: HeightFn;
  /** Triangles entirely below this height are discarded. */
  cullBelow?: number;
  chunkSize?: number;
  /** Override the default height/slope colouring. */
  colorAt?: (x: number, z: number, h: number, slope: number, out: THREE.Color) => THREE.Color;
  seed?: number;
  /** Skip grid cells whose centre this returns true for (e.g. covered by a finer mesh). */
  skip?: (x: number, z: number) => boolean;
  /** Mesh name prefix. */
  name?: string;
}

/** 2D value noise in [0, 1] for colour variation (cheap, deterministic). */
export function noise2D(x: number, z: number, seed = 0): number {
  return (noise1D(x + noise1D(z * 0.71, seed + 5) * 3.1, seed) + noise1D(z * 1.13 - x * 0.37, seed + 9)) * 0.25 + 0.5;
}

const SAND = color('sand');
const WET_SAND = shade('sand', 0.82, 'shallowWater', 0.15);
const SEABED = shade('sand', 0.7, 'shallowWater', 0.35);
const GRASS_L = color('foliageLight');
const GRASS_D = color('foliageDark');
const ROCK = color('rock');

export function defaultTerrainColor(x: number, z: number, h: number, slope: number, out: THREE.Color, seed = 0): THREE.Color {
  const n = noise2D(x * 0.045, z * 0.045, seed);
  if (h < -0.15) return out.copy(SEABED);
  if (h < 0.25) return out.copy(WET_SAND);
  const beachTop = 1.1 + n * 0.6;
  if (h < beachTop && slope < 0.9) return out.copy(SAND).multiplyScalar(0.96 + n * 0.08);
  if (slope > 0.75) return out.copy(ROCK).multiplyScalar(0.9 + n * 0.15);
  out.copy(GRASS_L).lerp(GRASS_D, Math.min(1, Math.max(0, (n - 0.35) * 1.6)));
  // Lighter grass near the beach edge.
  if (h < beachTop + 0.6) out.lerp(SAND, 0.35);
  return out;
}

export function buildTerrain(opts: TerrainOptions): THREE.Group {
  const { minX, maxX, minZ, maxZ, step, height } = opts;
  const cullBelow = opts.cullBelow ?? -5;
  const chunk = opts.chunkSize ?? 160;
  const nx = Math.ceil((maxX - minX) / step);
  const nz = Math.ceil((maxZ - minZ) / step);
  const hs = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) hs[j * (nx + 1) + i] = height(minX + i * step, minZ + j * step);

  const buckets = new Map<string, { pos: number[]; col: number[] }>();
  const c = new THREE.Color();
  const tri = (ax: number, az: number, ah: number, bx: number, bz: number, bh: number, cx: number, cz: number, ch: number): void => {
    if (ah < cullBelow && bh < cullBelow && ch < cullBelow) return;
    const mx = (ax + bx + cx) / 3;
    const mz = (az + bz + cz) / 3;
    const mh = (ah + bh + ch) / 3;
    // Slope from the face normal.
    const ux = bx - ax, uy = bh - ah, uz = bz - az;
    const vx = cx - ax, vy = ch - ah, vz = cz - az;
    const nxv = uy * vz - uz * vy, nyv = uz * vx - ux * vz, nzv = ux * vy - uy * vx;
    const slope = Math.sqrt(nxv * nxv + nzv * nzv) / Math.abs(nyv || 1e-6);
    if (opts.colorAt) opts.colorAt(mx, mz, mh, slope, c);
    else defaultTerrainColor(mx, mz, mh, slope, c, opts.seed);
    const key = `${Math.floor(mx / chunk)},${Math.floor(mz / chunk)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { pos: [], col: [] }));
    b.pos.push(ax, ah, az, bx, bh, bz, cx, ch, cz);
    for (let k = 0; k < 3; k++) b.col.push(c.r, c.g, c.b);
  };

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = minX + i * step, x1 = x0 + step;
      const z0 = minZ + j * step, z1 = z0 + step;
      if (opts.skip?.(x0 + step / 2, z0 + step / 2)) continue;
      const h00 = hs[j * (nx + 1) + i]!, h10 = hs[j * (nx + 1) + i + 1]!;
      const h01 = hs[(j + 1) * (nx + 1) + i]!, h11 = hs[(j + 1) * (nx + 1) + i + 1]!;
      // Alternate the diagonal for a less regular, more hand-made look.
      if ((i + j) % 2 === 0) {
        tri(x0, z0, h00, x0, z1, h01, x1, z0, h10);
        tri(x1, z0, h10, x0, z1, h01, x1, z1, h11);
      } else {
        tri(x0, z0, h00, x0, z1, h01, x1, z1, h11);
        tri(x0, z0, h00, x1, z1, h11, x1, z0, h10);
      }
    }
  }

  const group = new THREE.Group();
  group.name = opts.name ?? 'terrain';
  for (const [key, b] of buckets) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, stylisedMaterial);
    mesh.name = `terrain:${key}`;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.layers.enable(SEABED_LAYER);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }
  return group;
}

/** Smooth radial island profile: beach → grassy rise, reef ring offshore. */
export interface RadialProfile {
  /** Radius at sea level (before shape noise). */
  radius: number;
  /** Peak height of the interior. */
  peak: number;
  /** Width of the beach ramp (metres). */
  beach: number;
  /** Shape irregularity 0–0.4. */
  wobble: number;
  /** Fringing reef: distance from shore and depth below the surface (0 = none). */
  reefOffset: number;
  reefDepth: number;
  seed: number;
}

export function radialRadius(p: RadialProfile, angle: number): number {
  const a = angle;
  const w = Math.sin(a * 3 + p.seed) * 0.5 + Math.sin(a * 5 + p.seed * 2.3) * 0.3 + Math.sin(a * 2 - p.seed) * 0.4;
  return p.radius * (1 + w * p.wobble * 0.55);
}

/** Height function for a radial island centred on the origin. */
export function radialHeight(p: RadialProfile): HeightFn {
  return (x, z) => {
    const r = Math.hypot(x, z);
    const R = radialRadius(p, Math.atan2(z, x));
    const d = R - r; // + inland
    let h: number;
    if (d >= 0) {
      // Beach ramp to ~1 m, then a soft rise to the peak.
      const beach = Math.min(1, d / p.beach);
      const inland = Math.max(0, d - p.beach) / Math.max(R - p.beach, 1);
      h = beach * 1.0 + Math.sin(Math.min(1, inland) * Math.PI * 0.5) * p.peak;
      h += (noise2D(x * 0.08, z * 0.08, p.seed) - 0.5) * Math.min(1, inland * 3) * p.peak * 0.35;
    } else {
      const s = -d; // distance offshore
      if (p.reefDepth <= 0) {
        h = Math.max(-12, -s * 0.35);
      } else {
        // Shallow lagoon inside the reef, a crest just below the surface, then a drop-off.
        const base = s < p.reefOffset ? Math.max(-s * 0.35, -2.2) : -2.2 - (s - p.reefOffset) * 0.9;
        const crest = Math.exp(-(((s - p.reefOffset) / 4) ** 2));
        h = Math.max(-12, Math.max(base, -12 + (12 - p.reefDepth) * crest));
      }
    }
    return h;
  };
}
