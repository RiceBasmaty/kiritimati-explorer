/**
 * Seabirds: a few gulls/terns circling lazily over land and occasionally over
 * the boat, alternating flaps and glides. Tiny painted meshes, CPU animated.
 */
import * as THREE from 'three';
import { paint, stylisedDoubleMaterial } from '../style/materials';
import { shade } from '../style/palette';

interface Bird {
  root: THREE.Group;
  left: THREE.Object3D;
  right: THREE.Object3D;
  angle: number;
  radius: number;
  height: number;
  speed: number;
  phase: number;
  cx: number;
  cz: number;
}

function wingGeometry(side: number): THREE.BufferGeometry {
  // Swept, slightly angled wing with a dark tip.
  const g = new THREE.BufferGeometry();
  const s = side;
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.18, s * 0.55, 0.05, -0.12, 0, 0, 0.22, s * 0.55, 0.05, -0.12, s * 1.1, 0.0, 0.18, 0, 0, 0.22], 3));
  const tip = shade('ink', 1.2);
  return paint(g, 'whitewash', { jitter: 0, faceColor: (cx) => (Math.abs(cx) > 0.5 ? tip : null) });
}

export class Birds {
  readonly group = new THREE.Group();
  private readonly birds: Bird[] = [];
  private time = 0;

  constructor(count = 6) {
    this.group.name = 'birds';
    const body = new THREE.ConeGeometry(0.12, 0.7, 4);
    body.rotateX(-Math.PI / 2);
    const bodyGeo = paint(body, 'whitewash', { jitter: 0 });
    const wingL = wingGeometry(-1);
    const wingR = wingGeometry(1);
    for (let i = 0; i < count; i++) {
      const root = new THREE.Group();
      root.add(new THREE.Mesh(bodyGeo, stylisedDoubleMaterial));
      const left = new THREE.Mesh(wingL, stylisedDoubleMaterial);
      const right = new THREE.Mesh(wingR, stylisedDoubleMaterial);
      root.add(left, right);
      root.scale.setScalar(1.3);
      this.group.add(root);
      this.birds.push({ root, left, right, angle: i * 1.7, radius: 18 + (i % 3) * 9, height: 16 + (i % 4) * 5, speed: 0.22 + (i % 3) * 0.05, phase: i * 2.3, cx: 0, cz: 0 });
    }
  }

  /**
   * @param anchors circling centres (e.g. loaded islands); the boat is used when none are near
   */
  update(dt: number, boatX: number, boatZ: number, anchors: ReadonlyArray<{ x: number; z: number }>): void {
    this.time += dt;
    let near: { x: number; z: number } | null = null;
    let best = 260;
    for (const a of anchors) {
      const d = Math.hypot(a.x - boatX, a.z - boatZ);
      if (d < best) {
        best = d;
        near = a;
      }
    }
    this.birds.forEach((b, i) => {
      // Half the flock follows the boat at sea, the rest stays over the nearest land.
      const target = near && i % 2 === 0 ? near : { x: boatX + Math.cos(i) * 25, z: boatZ + Math.sin(i) * 25 };
      b.cx += (target.x - b.cx) * Math.min(1, dt * 0.15);
      b.cz += (target.z - b.cz) * Math.min(1, dt * 0.15);
      if (Math.hypot(target.x - b.cx, target.z - b.cz) > 600) {
        b.cx = target.x;
        b.cz = target.z;
      }
      b.angle += b.speed * dt * (i % 2 ? 1 : -1);
      const x = b.cx + Math.cos(b.angle) * b.radius;
      const z = b.cz + Math.sin(b.angle) * b.radius;
      const y = b.height + Math.sin(this.time * 0.4 + b.phase) * 2;
      b.root.position.set(x, y, z);
      // Face along the circle tangent, banking into the turn.
      const dir = i % 2 ? 1 : -1;
      b.root.rotation.set(0, -b.angle - (dir > 0 ? Math.PI : 0), dir * 0.35, 'YXZ');
      const gliding = Math.sin(this.time * 0.5 + b.phase) > 0.2;
      const flap = gliding ? 0.08 : Math.sin(this.time * 9 + b.phase) * 0.55;
      b.left.rotation.z = -flap;
      b.right.rotation.z = flap;
    });
  }

  dispose(): void {
    const seen = new Set<THREE.BufferGeometry>();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh && !seen.has(o.geometry)) {
        seen.add(o.geometry);
        o.geometry.dispose();
      }
    });
  }
}
