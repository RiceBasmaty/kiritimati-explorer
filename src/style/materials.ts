/**
 * The shared stylised material. Every lit mesh in the world uses one of the
 * two instances below (single/double sided). Colour comes from vertex
 * colours (palette tokens baked per face, with AO and variation), so whole
 * islands merge into a handful of draw calls.
 *
 * Look: 4-band toon ramp, cool shadow tint, soft warm rim light.
 * Motion: an optional `sway` vertex attribute (weight, frequency) bends
 * foliage, flags and pennants with the wind in the vertex shader.
 */
import * as THREE from 'three';
import { color, type Token } from './palette';

/** Uniforms shared by every stylised material and custom shader. Updated once per frame. */
export const globalUniforms = {
  uTime: { value: 0 },
  /** Direction the wind blows TOWARD (world x/z, unit). */
  uWind: { value: new THREE.Vector2(-1, 0) },
  uWindStrength: { value: 1 },
  uShadowTint: { value: new THREE.Color() },
  uShadowTintStrength: { value: 0.4 },
  uRimColor: { value: new THREE.Color() },
  uRimStrength: { value: 0.3 },
};

function rampTexture(): THREE.DataTexture {
  // Soft ramp (cosy, not hard toon): light core shadow, gentle terminator.
  // Linear filtering blends the four samples into soft steps.
  const bands = [150, 192, 236, 255];
  const data = new Uint8Array(bands.length * 4);
  bands.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  const tex = new THREE.DataTexture(data, bands.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const RAMP = rampTexture();

const SWAY_VERTEX = /* glsl */ `
#include <begin_vertex>
{
  float w = sway.x;
  if (w > 0.0) {
#ifdef USE_INSTANCING
    mat4 swayModel = modelMatrix * instanceMatrix;
#else
    mat4 swayModel = modelMatrix;
#endif
    vec3 wp = (swayModel * vec4(transformed, 1.0)).xyz;
    float phase = dot(wp.xz, vec2(0.21, 0.17));
    float f = max(sway.y, 0.1);
    vec3 dir = vec3(uWind.x, 0.0, uWind.y);
    vec3 perp = vec3(-uWind.y, 0.0, uWind.x);
    float gust = 0.75 + 0.25 * sin(uTime * 0.37 + phase * 0.3);
    vec3 offset = dir * (0.5 + 0.5 * sin(uTime * f + phase)) * w * 0.35 * uWindStrength * gust
                + perp * sin(uTime * f * 1.9 + phase - w * 3.0) * w * 0.22;
    // Back into object space (rotation + uniform scale: R^T offset / s).
    float s2 = dot(swayModel[0].xyz, swayModel[0].xyz);
    transformed += offset * mat3(swayModel) / max(s2, 1e-6);
  }
}
`;

const TINT_FRAGMENT = /* glsl */ `
{
  // How directly lit is this fragment? 0 = in shadow / facing away.
  float albedo = max(dot(diffuseColor.rgb, vec3(0.3333)), 0.001);
  float direct = dot(reflectedLight.directDiffuse, vec3(0.3333)) / albedo;
  float shadowness = 1.0 - smoothstep(0.08, 0.7, direct);
  outgoingLight = mix(outgoingLight, outgoingLight * uShadowTint * 1.7, shadowness * uShadowTintStrength);
  // Soft rim light from behind the silhouette, warm like the sun.
  float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
  outgoingLight += uRimColor * rim * uRimStrength * diffuseColor.rgb;
#if defined(CLOTH) && NUM_DIR_LIGHTS > 0
  // Thin cloth glows warm when the sun is behind it instead of going dark.
  float back = max(0.0, -dot(normal, directionalLights[0].direction));
  outgoingLight += diffuseColor.rgb * directionalLights[0].color * back * 0.32;
  outgoingLight = mix(outgoingLight, outgoingLight / (uShadowTint * 1.7), back * shadowness * uShadowTintStrength * 0.8);
#endif
}
#include <opaque_fragment>
`;

function createStylised(side: THREE.Side, name: string, cloth = false): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: RAMP, side });
  m.name = name;
  if (cloth) m.defines = { CLOTH: '' };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, globalUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 sway;
uniform float uTime;
uniform vec2 uWind;
uniform float uWindStrength;`,
      )
      .replace('#include <begin_vertex>', SWAY_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uShadowTint;
uniform float uShadowTintStrength;
uniform vec3 uRimColor;
uniform float uRimStrength;`,
      )
      .replace('#include <opaque_fragment>', TINT_FRAGMENT);
  };
  // All instances share one program.
  m.customProgramCacheKey = () => (cloth ? 'stylised-cloth-v1' : 'stylised-v1');
  return m;
}

export const stylisedMaterial = createStylised(THREE.FrontSide, 'stylised');
export const stylisedDoubleMaterial = createStylised(THREE.DoubleSide, 'stylised-double');
/** Double-sided with back-lit translucency: sails, pennants, flags. */
export const clothMaterial = createStylised(THREE.DoubleSide, 'stylised-cloth', true);

/** Flat decals draped on the terrain (roads): pulled towards the camera in depth, finer layers further. */
export function decalMaterial(name: string, layer: number): THREE.MeshToonMaterial {
  const m = createStylised(THREE.FrontSide, name);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1 - layer;
  m.polygonOffsetUnits = -2 - 2 * layer;
  return m;
}

export interface PaintOptions {
  /** Random per-face brightness variation (0.04 = ±4%). */
  jitter?: number;
  /** Ambient occlusion: darken the bottom `ao` metres of the part (0 = off). */
  ao?: number;
  /** Seed for deterministic jitter. */
  seed?: number;
  /** Per-face colour override, given the face centroid. */
  faceColor?: (cx: number, cy: number, cz: number, face: number) => THREE.Color | null;
  /** Per-vertex sway weight, given height within the part (0 bottom – 1 top). Frequency is `swayFrequency`. */
  sway?: (t01: number, x: number, y: number, z: number) => number;
  swayFrequency?: number;
}

const tmp = new THREE.Color();

function hash3(x: number, y: number, z: number, seed: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 4.581) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Bake palette colour, variation and AO into a geometry's vertex colours and
 * make it flat-shaded (non-indexed, face normals). Returns a new geometry
 * with exactly `position`, `normal`, `color` and `sway`.
 */
export function paint(geometry: THREE.BufferGeometry, token: Token | THREE.Color, opts: PaintOptions = {}): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  g.computeVertexNormals(); // non-indexed → per-face normals = flat shading
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const sway = new Float32Array(n * 2);
  const base = token instanceof THREE.Color ? token : color(token);

  g.computeBoundingBox();
  const box = g.boundingBox!;
  const minY = box.min.y;
  const height = Math.max(box.max.y - minY, 1e-3);
  const jitter = opts.jitter ?? 0.035;
  const ao = opts.ao ?? 0;
  const seed = opts.seed ?? 1;

  for (let f = 0; f < n; f += 3) {
    const cx = (pos.getX(f) + pos.getX(f + 1) + pos.getX(f + 2)) / 3;
    const cy = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / 3;
    const cz = (pos.getZ(f) + pos.getZ(f + 1) + pos.getZ(f + 2)) / 3;
    const override = opts.faceColor?.(cx, cy, cz, f / 3);
    const k = 1 + (hash3(cx, cy, cz, seed) * 2 - 1) * jitter;
    for (let v = f; v < f + 3; v++) {
      tmp.copy(override ?? base).multiplyScalar(k);
      if (ao > 0) {
        const t = Math.min(1, Math.max(0, (pos.getY(v) - minY) / ao));
        tmp.multiplyScalar(0.55 + 0.45 * (t * t * (3 - 2 * t)));
      }
      colors.set([tmp.r, tmp.g, tmp.b], v * 3);
      if (opts.sway) {
        sway[v * 2] = opts.sway((pos.getY(v) - minY) / height, pos.getX(v), pos.getY(v), pos.getZ(v));
        sway[v * 2 + 1] = opts.swayFrequency ?? 1.2;
      }
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('sway', new THREE.BufferAttribute(sway, 2));
  return g;
}

/** Convenience: a painted mesh using the shared material. */
export function paintedMesh(geometry: THREE.BufferGeometry, token: Token | THREE.Color, opts: PaintOptions & { doubleSide?: boolean } = {}): THREE.Mesh {
  const mesh = new THREE.Mesh(paint(geometry, token, opts), opts.doubleSide ? stylisedDoubleMaterial : stylisedMaterial);
  geometry.dispose();
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
