/**
 * Geometry batcher. Collects many small painted parts and merges them into a
 * few meshes, split into spatial chunks so frustum culling (camera and shadow)
 * still works on large islands. One material, so draw calls ≈ chunks × 2 sides.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clothMaterial, paint, stylisedMaterial, type PaintOptions } from '../style/materials';
import type { Token } from '../style/palette';

export type Vec3 = readonly [number, number, number];

export interface AddOptions extends PaintOptions {
  doubleSide?: boolean;
  /** Whether the part casts shadows. Default true. */
  castShadow?: boolean;
}

interface Bucket {
  geos: THREE.BufferGeometry[];
  doubleSide: boolean;
  cast: boolean;
}

export class Batch {
  private readonly buckets = new Map<string, Bucket>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  constructor(private readonly chunkSize = 140) {}

  /** Add a geometry (consumed) painted with a palette token, with an optional transform (Euler order YXZ). */
  add(geometry: THREE.BufferGeometry, token: Token | THREE.Color, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], scale: Vec3 | number = 1, opts: AddOptions = {}): void {
    if (typeof scale === 'number') this.s.setScalar(scale);
    else this.s.set(scale[0], scale[1], scale[2]);
    // Scale before painting so AO is measured in metres.
    geometry.scale(this.s.x, this.s.y, this.s.z);
    const g = paint(geometry, token, opts);
    geometry.dispose();
    this.e.set(rot[0], rot[1], rot[2], 'YXZ');
    this.q.setFromEuler(this.e);
    this.p.set(pos[0], pos[1], pos[2]);
    g.applyMatrix4(this.m.compose(this.p, this.q, this.s.set(1, 1, 1)));
    this.push(g, pos[0], pos[2], !!opts.doubleSide, opts.castShadow ?? true);
  }

  /** Add an already painted geometry in batch space (e.g. from `paint`). */
  addPainted(g: THREE.BufferGeometry, opts: { doubleSide?: boolean; castShadow?: boolean } = {}): void {
    g.computeBoundingBox();
    const c = g.boundingBox!.getCenter(this.p);
    this.push(g, c.x, c.z, !!opts.doubleSide, opts.castShadow ?? true);
  }

  private push(g: THREE.BufferGeometry, x: number, z: number, doubleSide: boolean, cast: boolean): void {
    const key = `${Math.floor(x / this.chunkSize)},${Math.floor(z / this.chunkSize)}:${doubleSide ? 'd' : 's'}:${cast ? 'c' : 'n'}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { geos: [], doubleSide, cast }));
    b.geos.push(g);
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [key, b] of this.buckets) {
      const merged = mergeGeometries(b.geos, false);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.doubleSide ? clothMaterial : stylisedMaterial);
      mesh.name = `${name}:${key}`;
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}
