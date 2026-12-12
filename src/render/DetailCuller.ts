/**
 * Distance culling for dense detail (vegetation and city chunks). Objects
 * opt in with `userData.cullDistance` (world units); they are hidden when
 * their bounding sphere is farther than that × the quality level's
 * `detailDistance` from the camera. Frustum culling still applies on top.
 * Runs a few times a second: chunks are large, so popping is rare and far.
 */
import * as THREE from 'three';

interface Entry {
  object: THREE.Mesh;
  centre: THREE.Vector3;
  radius: number;
  distance: number;
}

export class DetailCuller {
  private entries: Entry[] = [];
  private acc = Infinity;
  factor = 1;

  /** Re-scan after islands load or unload. */
  collect(root: THREE.Object3D): void {
    this.entries = [];
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const d = o.userData['cullDistance'] as number | undefined;
      if (!d || !(o instanceof THREE.Mesh)) return;
      const sphere = o.geometry.boundingSphere ?? (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere);
      const own = o instanceof THREE.InstancedMesh ? o.boundingSphere : null;
      const s = (own ?? sphere)?.clone().applyMatrix4(o.matrixWorld);
      if (!s) return;
      this.entries.push({ object: o, centre: s.center, radius: s.radius, distance: d });
    });
    this.acc = Infinity;
  }

  update(dt: number, camera: THREE.Vector3Like): void {
    this.acc += dt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    for (const e of this.entries) {
      const d = Math.hypot(e.centre.x - camera.x, e.centre.z - camera.z) - e.radius;
      e.object.visible = d < e.distance * this.factor;
    }
  }
}
