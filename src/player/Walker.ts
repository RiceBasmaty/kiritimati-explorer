/**
 * The player on foot: walking physics plus a labelled placeholder figure (1.75 m) until
 * "Claude chat: models" delivers the walker. Legs and arms swing with the pace; in water
 * the figure wades (its feet stay on the bottom, the water hides the legs).
 */
import * as THREE from 'three';
import { angleDiff, damp } from '../core/math';
import { createWalkerState, stepWalker, type WalkerInput, type WalkerState, type WalkerWorld } from './WalkerPhysics';

const SKIN = 0xd9a77e;
const SHIRT = 0x3f7fa8;
const SHORTS = 0x6b5a45;
const HAT = 0xe8dcc0;

function part(geo: THREE.BufferGeometry, colour: number, y: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: colour }));
  m.position.y = y;
  m.castShadow = true;
  return m;
}

export class Walker {
  readonly state: WalkerState = createWalkerState();
  private readonly prev: WalkerState = createWalkerState();
  readonly root = new THREE.Group();
  private readonly legs: THREE.Object3D[] = [];
  private readonly arms: THREE.Object3D[] = [];
  readonly renderPosition = new THREE.Vector3();
  renderHeading = 0;
  private phase = 0;
  private y = 0;

  constructor() {
    this.root.name = 'placeholder:walker';
    this.root.userData['label'] = 'Walker — placeholder until the delivered model';
    const body = part(new THREE.CapsuleGeometry(0.2, 0.45, 3, 8), SHIRT, 1.15);
    const head = part(new THREE.SphereGeometry(0.13, 10, 8), SKIN, 1.6);
    const hat = part(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 12), HAT, 1.7);
    const crown = part(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 10), HAT, 1.75);
    this.root.add(body, head, hat, crown);
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.1, 0.85, 0);
      const leg = part(new THREE.CapsuleGeometry(0.075, 0.6, 3, 6), SHORTS, -0.4);
      hip.add(leg);
      this.legs.push(hip);
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.27, 1.38, 0);
      const arm = part(new THREE.CapsuleGeometry(0.055, 0.45, 3, 6), SKIN, -0.28);
      shoulder.add(arm);
      this.arms.push(shoulder);
      this.root.add(hip, shoulder);
    }
    this.root.visible = false;
  }

  addTo(parent: THREE.Object3D): void {
    parent.add(this.root);
  }

  place(x: number, z: number, heading: number): void {
    Object.assign(this.state, { x, z, heading, speed: 0 });
    Object.assign(this.prev, this.state);
  }

  fixedUpdate(dt: number, input: WalkerInput, world: WalkerWorld): void {
    Object.assign(this.prev, this.state);
    stepWalker(this.state, input, world, dt);
  }

  get speed(): number {
    return Math.abs(this.state.speed);
  }

  render(alpha: number, dt: number, ground: (x: number, z: number) => number): void {
    const s = this.state, p = this.prev;
    const x = p.x + (s.x - p.x) * alpha, z = p.z + (s.z - p.z) * alpha;
    const heading = p.heading + angleDiff(p.heading, s.heading) * alpha;
    this.renderHeading = heading;
    this.y = damp(this.y, ground(x, z), 20, dt);
    this.renderPosition.set(x, this.y, z);
    this.root.position.copy(this.renderPosition);
    // The figure faces −z at rotation 0, like our heading 0 (north).
    this.root.rotation.y = -heading;
    // Stride: about 1.4 m per step at a walk.
    this.phase += (s.speed / 1.4) * Math.PI * dt;
    const swing = Math.sin(this.phase) * Math.min(1, Math.abs(s.speed) / 3) * 0.6;
    this.legs[0]!.rotation.x = swing;
    this.legs[1]!.rotation.x = -swing;
    this.arms[0]!.rotation.x = -swing * 0.8;
    this.arms[1]!.rotation.x = swing * 0.8;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.root.removeFromParent();
  }
}
