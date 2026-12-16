/**
 * Procedural low-poly 4x4: a boxy, two-tone classic off-roader (cream body,
 * black trim, dark glass, round lamps, roof rack, spare wheel on the tailgate),
 * painted from the palette and flat shaded like everything else.
 * Real size: 4.45 m long, 1.82 m wide, 1.8 m tall. Local frame: nose toward -z,
 * right +x, ground at y = 0. Purely visual: reads car state, never writes physics.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { paint, stylisedMaterial } from '../style/materials';
import { shade } from '../style/palette';

export const CAR_SIZE = { length: 4.45, width: 1.82, height: 1.8, wheelRadius: 0.4, wheelBase: 2.7, track: 1.6 } as const;

const COLOUR = {
  body: shade('sand', 0.98, 'timber', 0.5),
  roof: shade('sand', 1.04, 'whitewash', 0.35),
  trim: shade('ink', 0.95),
  glass: shade('ink', 1.05, 'glass', 0.28),
  tyre: shade('ink', 0.8),
  hub: shade('whitewash', 0.92),
  lamp: shade('whitewash', 1),
  amber: shade('roofRed', 1, 'sand', 0.55),
  tail: shade('roofRed', 0.95),
  plate: shade('sand', 1, 'roofRed', 0.12),
  rack: shade('ink', 1.2, 'rock', 0.2),
};

function box(w: number, h: number, l: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, l).translate(x, y, z);
}

/** A side profile [(z, y), …] extruded across `width`, centred on x = 0, with chamfered edges. */
function profile(points: ReadonlyArray<readonly [number, number]>, width: number, bevel = 0.035): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 1 });
  // Extruded along +z with the profile in x/y: turn it so the profile's x becomes the car's z.
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2 - bevel, 0, 0);
  return g;
}

function cylinder(r: number, len: number, segments: number, axis: 'x' | 'z'): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, segments);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else g.rotateX(Math.PI / 2);
  return g;
}

function painted(parts: Array<[THREE.BufferGeometry, THREE.Color]>): THREE.BufferGeometry {
  const geos = parts.map(([g, c]) => {
    const p = paint(g, c, { jitter: 0.02 });
    g.dispose();
    return p;
  });
  const merged = mergeGeometries(geos)!;
  for (const g of geos) g.dispose();
  return merged;
}

function buildBody(): THREE.BufferGeometry {
  const { width } = CAR_SIZE;
  const half = CAR_SIZE.length / 2;
  const parts: Array<[THREE.BufferGeometry, THREE.Color]> = [];
  const add = (g: THREE.BufferGeometry, c: THREE.Color): void => void parts.push([g, c]);

  // Main body: flat sides, a bonnet sloping gently to the nose.
  add(profile([[-half, 0.64], [half, 0.64], [half, 1.2], [-0.95, 1.21], [-half, 1.12]], width), COLOUR.body);
  // Black lower trim band and bumpers.
  add(box(width + 0.04, 0.2, CAR_SIZE.length - 0.3, 0, 0.6, 0), COLOUR.trim);
  add(box(width + 0.08, 0.22, 0.24, 0, 0.62, -half - 0.06), COLOUR.trim);
  add(box(width + 0.08, 0.22, 0.24, 0, 0.62, half + 0.06), COLOUR.trim);
  // Wheel arch flares.
  for (const z of [-CAR_SIZE.wheelBase / 2, CAR_SIZE.wheelBase / 2]) {
    add(box(width + 0.1, 0.09, 1.08, 0, 0.88, z), COLOUR.trim);
  }
  // Glasshouse: a steep windscreen, upright tailgate, pillars painted body colour.
  add(profile([[-0.95, 1.2], [2.1, 1.2], [2.1, 1.63], [-0.6, 1.63]], width - 0.16, 0.02), COLOUR.glass);
  for (const [z, l] of [[0.45, 0.14], [1.32, 0.14], [2.06, 0.1]] as const) add(box(width - 0.12, 0.43, l, 0, 1.415, z), COLOUR.body);
  // A-pillars follow the windscreen slope.
  for (const s of [-1, 1]) {
    // From the scuttle (z -0.95, y 1.2) back to the roof (z -0.6, y 1.63): tilt the top toward the tail.
    const g = box(0.07, 0.54, 0.09, 0, 0, 0);
    g.rotateX(Math.atan2(0.35, 0.43));
    g.translate(s * (width / 2 - 0.1), 1.415, -0.775);
    add(g, COLOUR.body);
  }
  add(profile([[-0.64, 1.62], [2.15, 1.62], [2.15, 1.71], [-0.58, 1.71]], width - 0.08, 0.025), COLOUR.roof);
  // Roof rack: two rails and three bars.
  for (const s of [-1, 1]) add(box(0.06, 0.07, 2.3, s * 0.72, 1.77, 0.78), COLOUR.rack);
  for (const z of [-0.2, 0.75, 1.7]) add(box(1.5, 0.04, 0.06, 0, 1.79, z), COLOUR.rack);
  // Nose: grille, round headlamps, amber indicators, number plate.
  add(box(1.0, 0.3, 0.06, 0, 0.92, -half - 0.01), COLOUR.trim);
  for (const s of [-1, 1]) {
    add(cylinder(0.14, 0.07, 10, 'z').translate(s * 0.68, 0.93, -half - 0.02), COLOUR.lamp);
    add(box(0.18, 0.09, 0.05, s * 0.7, 0.76, -half - 0.01), COLOUR.amber);
    // Tail lamps and mirrors.
    add(box(0.18, 0.32, 0.05, s * 0.78, 0.96, half + 0.01), COLOUR.tail);
    add(box(0.16, 0.13, 0.08, s * (width / 2 + 0.1), 1.24, -0.82), COLOUR.trim);
  }
  add(box(0.52, 0.12, 0.03, 0, 0.62, -half - 0.19), COLOUR.plate);
  add(box(0.52, 0.12, 0.03, 0, 0.62, half + 0.19), COLOUR.plate);
  // Spare wheel on the tailgate.
  add(cylinder(0.36, 0.22, 10, 'z').translate(0, 1.0, half + 0.13), COLOUR.tyre);
  add(cylinder(0.17, 0.24, 8, 'z').translate(0, 1.0, half + 0.13), COLOUR.hub);
  return painted(parts);
}

function buildWheel(): THREE.BufferGeometry {
  const r = CAR_SIZE.wheelRadius;
  return painted([
    [cylinder(r, 0.3, 12, 'x'), COLOUR.tyre],
    [cylinder(r * 0.52, 0.32, 8, 'x'), COLOUR.hub],
    // A dark cap so the spin reads.
    [box(0.33, r * 0.16, r * 0.6, 0, 0, 0), COLOUR.trim],
  ]);
}

let shared: { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry } | null = null;

export class CarModel {
  readonly root = new THREE.Group();
  /** Pitches and rolls on the suspension; wheels stay on the ground. */
  readonly body = new THREE.Group();
  private readonly wheels: Array<{ pivot: THREE.Group; mesh: THREE.Mesh; front: boolean }> = [];
  private spin = 0;

  constructor() {
    shared ??= { body: buildBody(), wheel: buildWheel() };
    this.root.name = 'car';
    const body = new THREE.Mesh(shared.body, stylisedMaterial);
    body.castShadow = true;
    body.receiveShadow = true;
    this.body.add(body);
    this.root.add(this.body);
    const { track, wheelBase, wheelRadius } = CAR_SIZE;
    for (const front of [true, false]) {
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(s * (track / 2), wheelRadius, front ? -wheelBase / 2 : wheelBase / 2);
        const mesh = new THREE.Mesh(shared.wheel, stylisedMaterial);
        mesh.castShadow = true;
        if (s < 0) mesh.rotation.y = Math.PI; // hub faces outward on both sides
        pivot.add(mesh);
        this.root.add(pivot);
        this.wheels.push({ pivot, mesh, front });
      }
    }
  }

  /** Wheels roll with forward speed (m/s) and the fronts turn with the steering angle (radians, + = right). */
  animate(dt: number, forward: number, steer: number): void {
    this.spin = (this.spin + (forward / CAR_SIZE.wheelRadius) * dt) % (Math.PI * 2);
    for (const w of this.wheels) {
      w.pivot.rotation.y = w.front ? -steer : 0;
      // Euler XYZ: the spin is about the pivot's x axis on both sides (the left wheel's half-turn is applied first).
      w.mesh.rotation.x = -this.spin;
    }
  }

  set visible(v: boolean) {
    this.root.visible = v;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}
