/**
 * Foam wake: a fixed pool of instanced flat discs dropped behind the stern.
 * Each puff grows and fades (by shrinking), giving a cheap sense of speed.
 * One draw call, no allocation after construction.
 */
import * as THREE from 'three';
import { PALETTE } from '../kit/palette';

const MAX_PUFFS = 90;
const LIFETIME = 3.2;

interface Puff {
  x: number;
  z: number;
  age: number;
  size: number;
  alive: boolean;
}

export class Wake {
  readonly mesh: THREE.InstancedMesh;
  private readonly puffs: Puff[] = Array.from({ length: MAX_PUFFS }, () => ({ x: 0, z: 0, age: 0, size: 1, alive: false }));
  private next = 0;
  private spawnTimer = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  constructor() {
    const geo = new THREE.CircleGeometry(1, 10);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE.foam,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      fog: true,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PUFFS);
    this.mesh.name = 'wake';
    this.mesh.frustumCulled = false;
    this.mesh.count = MAX_PUFFS;
    this.s.set(0, 0, 0);
    for (let i = 0; i < MAX_PUFFS; i++) this.mesh.setMatrixAt(i, this.m.compose(this.p, this.q, this.s));
  }

  /**
   * @param sternX world position of the stern
   * @param speed boat speed (u/s); faster boats leave bigger, denser wakes
   * @param heightAt water height sampler so puffs ride the waves
   */
  update(dt: number, sternX: number, sternZ: number, sideX: number, sideZ: number, speed: number, heightAt: (x: number, z: number) => number): void {
    if (speed > 1.2) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = Math.max(0.05, 0.32 - speed * 0.018);
        const spread = 0.35 + speed * 0.03;
        for (const sgn of [-1, 1]) {
          const puff = this.puffs[this.next]!;
          this.next = (this.next + 1) % MAX_PUFFS;
          puff.x = sternX + sideX * spread * sgn;
          puff.z = sternZ + sideZ * spread * sgn;
          puff.age = 0;
          puff.size = 0.28 + speed * 0.025;
          puff.alive = true;
        }
      }
    }

    for (let i = 0; i < MAX_PUFFS; i++) {
      const puff = this.puffs[i]!;
      if (!puff.alive) continue;
      puff.age += dt;
      if (puff.age >= LIFETIME) {
        puff.alive = false;
        this.s.set(0, 0, 0);
      } else {
        const t = puff.age / LIFETIME;
        const r = puff.size * (1 + t * 3) * (1 - t * t);
        this.s.set(r, 1, r);
      }
      this.p.set(puff.x, heightAt(puff.x, puff.z) + 0.06, puff.z);
      this.mesh.setMatrixAt(i, this.m.compose(this.p, this.q, this.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
