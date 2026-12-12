/**
 * Sky dome: horizon-to-zenith gradient, HDR sun disc with glow (the only
 * things besides foam and glints bright enough to bloom), and up to three
 * layers of stylised toon clouds that drift with the wind.
 * Fog colour is the same horizon token, so sky, sea and land meet seamlessly.
 */
import * as THREE from 'three';
import { color } from '../style/palette';
import { sunDirection, type TimeOfDay } from '../style/timeOfDay';

const vertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always on the far plane
}
`;

const fragment = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec2 uCloudOffset;
uniform float uCloudCover;
uniform int uCloudLayers;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  // Warm band hugs the horizon; saturated blue takes over quickly above it.
  vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.42, pow(h, 0.6)));

  float s = max(dot(d, uSunDir), 0.0);
  // Warm glow that brightens the horizon around the sun.
  col += uSun * (pow(s, 10.0) * 0.28 + pow(s, 80.0) * 0.6) * (1.0 - smoothstep(0.0, 0.5, h) * 0.5);
  // Crisp HDR disc: blooms in post.
  col = mix(col, uSun * 14.0, smoothstep(0.99955, 0.99975, s));

  // Clouds: project the view ray onto layered planes.
  if (d.y > 0.0) {
    for (int i = 0; i < 3; i++) {
      if (i >= uCloudLayers) break;
      float fi = float(i);
      float scale = 0.55 + fi * 0.45;
      vec2 uv = d.xz / (d.y + 0.08) * scale + uCloudOffset * (0.6 + fi * 0.35) + fi * 7.3;
      float n = fbm(uv);
      float cover = mix(0.78, 0.46, uCloudCover) + fi * 0.03;
      float dens = smoothstep(cover, cover + 0.05, n);
      // Toon shading: compare with a sample nudged toward the sun.
      float n2 = fbm(uv - normalize(uSunDir.xz + 1e-4) * 0.06);
      float lit = step(n2, n + 0.012);
      vec3 cloud = mix(uCloudShade, uCloudLit, 0.35 + 0.65 * lit);
      // Silver lining near the sun.
      cloud += uSun * pow(s, 12.0) * 0.6 * (1.0 - dens * 0.5);
      dens *= smoothstep(0.0, 0.18, d.y) * (0.9 - fi * 0.15);
      col = mix(col, cloud, dens);
    }
  }
  // Below the horizon hold the horizon colour so fog and sky meet.
  col = mix(uHorizon, col, smoothstep(-0.02, 0.03, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly sunDir = new THREE.Vector3();
  private readonly cloudOffset = new THREE.Vector2();

  constructor(scene: THREE.Scene, tod: TimeOfDay) {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({
        name: 'sky',
        vertexShader: vertex,
        fragmentShader: fragment,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uSun: { value: new THREE.Color() },
          uSunDir: { value: this.sunDir },
          uCloudLit: { value: new THREE.Color() },
          uCloudShade: { value: new THREE.Color() },
          uCloudOffset: { value: this.cloudOffset },
          uCloudCover: { value: 0.5 },
          uCloudLayers: { value: 3 },
        },
      }),
    );
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -2;
    this.mesh.scale.setScalar(1000);
    scene.add(this.mesh);
    scene.fog = new THREE.Fog(0xffffff, tod.fogNear, tod.fogFar);
    this.apply(tod, scene);
  }

  apply(tod: TimeOfDay, scene: THREE.Scene): void {
    const u = this.mesh.material.uniforms;
    sunDirection(tod, this.sunDir);
    (u['uTop']!.value as THREE.Color).copy(color(tod.skyTop));
    (u['uHorizon']!.value as THREE.Color).copy(color(tod.skyHorizon));
    (u['uSun']!.value as THREE.Color).copy(color(tod.sunColor));
    (u['uCloudLit']!.value as THREE.Color).copy(color('whitewash')).lerp(color(tod.sunColor), 0.4);
    (u['uCloudShade']!.value as THREE.Color).copy(color(tod.skyTop)).lerp(color(tod.shadowTint), 0.35).lerp(color('whitewash'), 0.35);
    u['uCloudCover']!.value = tod.cloudCover;
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(color(tod.skyHorizon));
    fog.near = tod.fogNear;
    fog.far = tod.fogFar;
  }

  setCloudLayers(n: number): void {
    this.mesh.material.uniforms['uCloudLayers']!.value = n;
  }

  /** @param windX/windZ direction the wind blows toward */
  update(camera: THREE.Camera, dt: number, windX: number, windZ: number, strength: number): void {
    this.mesh.position.copy(camera.position);
    // Cloud uv is d.xz/(d.y) so moving the offset by +wind drifts clouds downwind.
    this.cloudOffset.x -= windX * strength * dt * 0.006;
    this.cloudOffset.y -= windZ * strength * dt * 0.006;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
