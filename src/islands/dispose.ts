import * as THREE from 'three';

/**
 * Dispose geometries under an object. Materials are shared via the kit cache
 * and intentionally left alive.
 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) o.geometry.dispose();
  });
  root.removeFromParent();
}
