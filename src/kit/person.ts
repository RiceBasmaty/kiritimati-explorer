/**
 * A simple low-poly person at true height (SCALE.person, 1.7 m), in an
 * everyday pose: standing on a jetty holding a mooring line, or carrying a
 * basket. Faceless, plain clothing in palette tones: a scale reference and
 * a quiet sign of life, never a caricature.
 */
import * as THREE from 'three';
import { SCALE } from '../core/scale';
import { shade, type Token } from '../style/palette';
import { Batch } from './batch';

export type Pose = 'line' | 'basket';

export function buildPerson(pose: Pose = 'line', shirt: Token = 'deepWater', seed = 0): THREE.Group {
  const b = new Batch(64);
  const H = SCALE.person;
  const k = H / 1.7; // proportions authored for 1.7 m
  const skin = shade('timber', 0.75 + (seed % 3) * 0.08, 'sand', 0.3);
  const cloth = shade(shirt, 0.95);
  const trousers = shade('ink', 1.2, 'sand', 0.15);
  // Legs (0–0.82), torso (0.82–1.42), head (1.47–1.70).
  for (const x of [-0.09, 0.09]) b.add(new THREE.CylinderGeometry(0.065 * k, 0.055 * k, 0.82 * k, 6), trousers, [x * k, 0.41 * k, 0]);
  b.add(new THREE.CylinderGeometry(0.17 * k, 0.15 * k, 0.6 * k, 8), cloth, [0, 1.12 * k, 0], [0, 0, 0], [1, 1, 0.65]);
  b.add(new THREE.CylinderGeometry(0.045 * k, 0.05 * k, 0.08 * k, 6), skin, [0, 1.46 * k, 0]);
  b.add(new THREE.SphereGeometry(0.11 * k, 8, 6), skin, [0, 1.59 * k, 0], [0, 0, 0], [0.9, 1.05, 1]);
  const arm = (x: number, rx: number, rz: number): void => {
    const g = new THREE.CylinderGeometry(0.04 * k, 0.045 * k, 0.6 * k, 5);
    g.translate(0, -0.3 * k, 0);
    b.add(g, cloth, [x * k, 1.38 * k, 0], [rx, 0, rz]);
  };
  if (pose === 'line') {
    // Both arms forward, hands together, holding a line that runs down to the boat.
    arm(-0.2, -0.9, 0.15);
    arm(0.2, -0.9, -0.15);
    const line = new THREE.CylinderGeometry(0.012, 0.012, 3, 4);
    line.rotateX(Math.PI / 2.6);
    b.add(line, shade('sand', 0.8), [0, 0.45 * k, -1.6 * k]);
  } else {
    // Basket on the hip.
    arm(-0.2, 0, 0.08);
    arm(0.2, -0.4, -0.5);
    b.add(new THREE.CylinderGeometry(0.2 * k, 0.16 * k, 0.22 * k, 8), shade('timber', 1.1, 'sand', 0.3), [0.33 * k, 0.95 * k, -0.12 * k]);
  }
  const g = new THREE.Group();
  g.add(b.build('person'));
  g.name = 'person';
  return g;
}
