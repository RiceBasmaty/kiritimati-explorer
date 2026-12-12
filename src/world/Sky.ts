/**
 * Sky dome, sun, lights and fog: everything that sets the mood.
 * A fixed warm late-afternoon light (no day/night cycle in the MVP; the ending
 * sunrise in Phase 5 will animate `setSun`).
 */
import * as THREE from 'three';
import { WORLD } from '../config';
import { PALETTE } from '../kit/palette';

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}
`;

const skyFragment = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uSun;
uniform vec3 uSunDir;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  col += uGlow * pow(s, 8.0) * 0.45;            // broad warm glow
  col = mix(col, uSun, smoothstep(0.9993, 0.9997, s)); // crisp sun disc
  // Below the horizon, hold the horizon colour so fog and sky meet seamlessly.
  col = mix(uHorizon, col, smoothstep(-0.02, 0.04, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sky {
  readonly group = new THREE.Group();
  readonly sunDirection: THREE.Vector3;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  private readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(scene: THREE.Scene) {
    // Afternoon sun in the north-west (southern hemisphere), ~24° above the horizon.
    this.sunDirection = new THREE.Vector3(-0.55, 0.42, -0.72).normalize();

    scene.fog = new THREE.Fog(PALETTE.fog, WORLD.FOG_NEAR, WORLD.FOG_FAR);
    scene.background = new THREE.Color(PALETTE.skyHorizon);

    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({
        name: 'sky',
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uZenith: { value: new THREE.Color(PALETTE.skyZenith) },
          uHorizon: { value: new THREE.Color(PALETTE.fog) },
          uGlow: { value: new THREE.Color(PALETTE.sunGlow) },
          uSun: { value: new THREE.Color(PALETTE.sun) },
          uSunDir: { value: this.sunDirection },
        },
      }),
    );
    this.dome.name = 'sky';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -2;
    this.dome.scale.setScalar(1000);
    this.group.add(this.dome);

    this.hemiLight = new THREE.HemisphereLight(0xcfe3f2, 0xd9b48a, 1.35);
    this.sunLight = new THREE.DirectionalLight(0xffe3bd, 2.1);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(100);
    this.group.add(this.hemiLight, this.sunLight, this.sunLight.target);
    scene.add(this.group);
  }

  /** Keep the dome centred on the camera so it never clips or parallaxes. */
  update(camera: THREE.Camera): void {
    this.dome.position.copy(camera.position);
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.dome.material.dispose();
  }
}
