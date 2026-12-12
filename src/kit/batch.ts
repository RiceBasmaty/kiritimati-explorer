/**
 * Geometry batcher: collect many small static parts, then merge them into one
 * mesh per material. A whole island becomes a handful of draw calls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export class Batch {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  /** Add a geometry (consumed: do not reuse it) with an optional transform. */
  add(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    pos: readonly [number, number, number] = [0, 0, 0],
    rot: readonly [number, number, number] = [0, 0, 0],
    scale: readonly [number, number, number] | number = 1,
  ): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    // Merging requires identical attribute sets; keep position + normal only.
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    this.e.set(rot[0], rot[1], rot[2], 'YXZ');
    this.q.setFromEuler(this.e);
    if (typeof scale === 'number') this.s.setScalar(scale);
    else this.s.set(scale[0], scale[1], scale[2]);
    this.p.set(pos[0], pos[1], pos[2]);
    g.applyMatrix4(this.m.compose(this.p, this.q, this.s));
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    let list = this.parts.get(material);
    if (!list) this.parts.set(material, (list = []));
    list.push(g);
  }

  /** Add an existing mesh hierarchy, baking world transforms relative to `root`. */
  addObject(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
      const g = (o.geometry as THREE.BufferGeometry).clone();
      const ng = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(ng.attributes)) if (name !== 'position' && name !== 'normal') ng.deleteAttribute(name);
      ng.applyMatrix4(o.matrixWorld);
      let list = this.parts.get(o.material);
      if (!list) this.parts.set(o.material, (list = []));
      list.push(ng);
    });
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, geos] of this.parts) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${name}:${material.name}`;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.parts.clear();
    return group;
  }
}
