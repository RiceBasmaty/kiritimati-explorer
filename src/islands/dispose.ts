import * as THREE from 'three';

/**
 * Dispose geometries under an object. Materials (kit cache) and prototype
 * geometries shared by instanced meshes (`userData.sharedGeometry`) stay alive.
 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    if ((o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) && !o.userData['sharedGeometry']) o.geometry.dispose();
  });
  root.removeFromParent();
}
