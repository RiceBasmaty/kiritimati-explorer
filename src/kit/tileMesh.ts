/**
 * Terrain meshes from node-sampled grids (the tile pyramid): one mesh per
 * square chunk, flat-shaded triangles with per-face colour (the toon look),
 * every `step`-th node (LOD), and a skirt along each chunk edge so chunks of
 * different resolutions never show cracks between them.
 */
import * as THREE from 'three';
import { stylisedMaterial } from '../style/materials';
import { SEABED_LAYER } from './terrain';

/** A regular grid of terrain nodes: heights in metres and a land class per node. */
export interface NodeGrid {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  readonly w: number;
  readonly h: number;
  /** Height at node (i, j). */
  at(i: number, j: number): number;
  /** Land class at a point in metres (same frame as x0/z0). */
  classAt(x: number, z: number): number;
}

export type ColourFn = (x: number, z: number, h: number, slope: number, cls: number, out: THREE.Color) => THREE.Color;

export interface GridMeshOptions {
  /** Node stride (1 = every sample). */
  step: number;
  /** Chunk size in nodes (a multiple of step). */
  chunkNodes: number;
  colour: ColourFn;
  /** Triangles entirely below this height are dropped (deep water: the ocean shader shows it). */
  cullBelow?: number;
  /** Skirt depth (metres). */
  skirt?: number;
  name: string;
}

/** Map of chunk key "ci,cj" (chunk index within the grid, from its origin node) → mesh. */
export function buildGridMeshes(g: NodeGrid, o: GridMeshOptions): Map<string, THREE.Mesh> {
  const out = new Map<string, THREE.Mesh>();
  const cull = o.cullBelow ?? -11.5;
  const skirt = o.skirt ?? 4;
  const c = new THREE.Color();
  const s = o.step;
  for (let cj = 0; cj * o.chunkNodes < g.h - 1; cj++) {
    for (let ci = 0; ci * o.chunkNodes < g.w - 1; ci++) {
      const i0 = ci * o.chunkNodes, j0 = cj * o.chunkNodes;
      const i1 = Math.min(g.w - 1, i0 + o.chunkNodes), j1 = Math.min(g.h - 1, j0 + o.chunkNodes);
      const pos: number[] = [];
      const col: number[] = [];
      const X = (i: number): number => g.x0 + i * g.cell;
      const Z = (j: number): number => g.z0 + j * g.cell;
      const tri = (ai: number, aj: number, bi: number, bj: number, ci2: number, cj2: number): void => {
        const ah = g.at(ai, aj), bh = g.at(bi, bj), ch = g.at(ci2, cj2);
        if (ah < cull && bh < cull && ch < cull) return;
        const ax = X(ai), az = Z(aj), bx = X(bi), bz = Z(bj), cx = X(ci2), cz = Z(cj2);
        const ux = bx - ax, uy = bh - ah, uz = bz - az;
        const vx = cx - ax, vy = ch - ah, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const slope = Math.sqrt(nx * nx + nz * nz) / Math.abs(ny || 1e-6);
        const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
        o.colour(mx, mz, (ah + bh + ch) / 3, slope, g.classAt(mx, mz), c);
        pos.push(ax, ah, az, bx, bh, bz, cx, ch, cz);
        for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
      };
      for (let j = j0; j < j1; j += s) {
        for (let i = i0; i < i1; i += s) {
          const ii = Math.min(i + s, i1), jj = Math.min(j + s, j1);
          if (((i / s) + (j / s)) % 2 === 0) {
            tri(i, j, i, jj, ii, j);
            tri(ii, j, i, jj, ii, jj);
          } else {
            tri(i, j, i, jj, ii, jj);
            tri(i, j, ii, jj, ii, j);
          }
        }
      }
      if (!pos.length) continue;
      // Skirts: hang each border edge down by `skirt`, coloured like the edge.
      const edge = (ai: number, aj: number, bi: number, bj: number): void => {
        const ah = g.at(ai, aj), bh = g.at(bi, bj);
        if (ah < cull && bh < cull) return;
        const ax = X(ai), az = Z(aj), bx = X(bi), bz = Z(bj);
        o.colour((ax + bx) / 2, (az + bz) / 2, (ah + bh) / 2, 2, g.classAt((ax + bx) / 2, (az + bz) / 2), c);
        c.multiplyScalar(0.8);
        // Both windings: the skirt is seen from whichever side the coarser neighbour leaves open.
        pos.push(ax, ah, az, bx, bh - skirt, bz, bx, bh, bz, ax, ah, az, ax, ah - skirt, az, bx, bh - skirt, bz);
        pos.push(ax, ah, az, bx, bh, bz, bx, bh - skirt, bz, ax, ah, az, bx, bh - skirt, bz, ax, ah - skirt, az);
        for (let k = 0; k < 12; k++) col.push(c.r, c.g, c.b);
      };
      for (let i = i0; i < i1; i += s) {
        const ii = Math.min(i + s, i1);
        edge(i, j0, ii, j0);
        edge(ii, j1, i, j1);
      }
      for (let j = j0; j < j1; j += s) {
        const jj = Math.min(j + s, j1);
        edge(i0, jj, i0, j);
        edge(i1, j, i1, jj);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, stylisedMaterial);
      mesh.name = `${o.name}:${ci},${cj}`;
      mesh.receiveShadow = true;
      mesh.layers.enable(SEABED_LAYER);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      out.set(`${ci},${cj}`, mesh);
    }
  }
  return out;
}
