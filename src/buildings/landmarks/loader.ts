/**
 * Landmark models made in Blender (tools/blender/*.py) and exported as GLB
 * with vertex colours only. Each is loaded once and cloned; materials are
 * replaced by the shared stylised material so landmarks share the lighting,
 * grading and shadow tint of everything else.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { stylisedMaterial } from '../../style/materials';

export interface Landmark {
  object: THREE.Object3D;
  triangles: number;
}

const cache = new Map<string, Promise<{ scene: THREE.Object3D; triangles: number }>>();
const loader = new GLTFLoader();

function prepare(scene: THREE.Object3D): number {
  let triangles = 0;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('sway')) g.setAttribute('sway', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    triangles += (g.index ? g.index.count : n) / 3;
    o.material = stylisedMaterial;
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return triangles;
}

export function loadLandmark(path: string): Promise<Landmark> {
  let p = cache.get(path);
  if (!p) {
    const url = `${import.meta.env.BASE_URL}${path}`;
    p = loader.loadAsync(url).then((gltf) => ({ scene: gltf.scene, triangles: prepare(gltf.scene) }));
    p.catch((e: unknown) => console.error(`landmark ${path}:`, e));
    cache.set(path, p);
  }
  return p.then(({ scene, triangles }) => ({ object: scene.clone(), triangles }));
}
