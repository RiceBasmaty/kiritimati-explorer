/**
 * Materials for scattered plants and rocks (instanced):
 * - `plantMaterial`: vertex colours × instance colour, wind sway on the `sway` attribute,
 *   and for grass a fade with distance (clumps sink into the ground, no popping);
 * - `impostorMaterial`: camera-facing cards from a baked atlas, lit by the scene's sun and
 *   sky like the rest of the world (so they sit in the same light at any time of day).
 */
import * as THREE from 'three';
import { globalUniforms } from '../style/materials';

/** The player in render space (set each frame by Vegetation). */
export const vegetationUniforms = {
  uCenter: { value: new THREE.Vector2() },
  /** Quality's detail distance multiplier (ranges scale with it). */
  uDetail: { value: 1 },
};

/**
 * @param keepNormals blades whose normals point up (grass, tussock): both faces keep them, so
 *   a clump is lit like the ground it grows from instead of going dark on its back faces.
 */
export function plantMaterial(opts: { name: string; fadeAt?: number; sway: number; side?: THREE.Side; keepNormals?: boolean }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: opts.side ?? THREE.FrontSide });
  m.name = opts.name;
  const fade = opts.fadeAt ?? 0;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, vegetationUniforms, { uTime: globalUniforms.uTime, uWind: globalUniforms.uWind, uWindStrength: globalUniforms.uWindStrength });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float sway;
uniform vec2 uCenter;
uniform float uDetail;
uniform float uTime;
uniform vec2 uWind;
uniform float uWindStrength;`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
{
  vec4 root = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  ${fade > 0 ? `float d = distance(root.xz, uCenter);
  float k = 1.0 - smoothstep(${(fade * 0.7).toFixed(1)} * uDetail, ${fade.toFixed(1)} * uDetail, d);
  transformed *= vec3(mix(0.4, 1.0, k), k, mix(0.4, 1.0, k));` : ''}
  // Gusts roll across the ground along the wind; each clump answers a little late.
  float ph = uTime * 1.6 - dot(root.xz, uWind) * 0.09 + root.x * 0.013;
  float gust = 0.55 + 0.45 * sin(uTime * 0.37 - dot(root.xz, uWind) * 0.011);
  float s = ${opts.sway.toFixed(3)} * sway * uWindStrength * gust * (0.6 + 0.4 * sin(ph));
  // Wind in the instance's own frame (instances are rotated about y).
  vec3 w = inverse(mat3(instanceMatrix)) * vec3(uWind.x, 0.0, uWind.y);
  // (in metres in the world: undo the instance scale the matrix applies afterwards)
  transformed.xz += normalize(w.xz) * s / length(instanceMatrix[1].xyz);
}`,
      );
  };
  if (opts.keepNormals) {
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (shader, r) => {
      base.call(m, shader, r);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
  normal *= faceDirection;
#endif`,
      );
    };
  }
  m.customProgramCacheKey = () => `plant-${fade}-${opts.sway}-${opts.keepNormals ? 1 : 0}`;
  return m;
}

/**
 * Impostors: a quad (x −0.5..0.5, y 0..1) per instance, turned about y to face the camera.
 * Instance matrix: translation + uniform scale (width and height are in the attribute `card`).
 * Attribute `cell` gives the atlas rectangle (u0, v0, du, dv).
 */
export function impostorMaterial(atlas: THREE.Texture): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
  m.name = 'impostor';
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 cell;
attribute vec2 card;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `vec4 bbRoot = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
vec2 bbView = cameraPosition.xz - bbRoot.xz;
bbView = length(bbView) > 0.001 ? normalize(bbView) : vec2(0.0, 1.0);
// Lit as a rounded crown: facing the viewer and the sky.
vec3 objectNormal = normalize(vec3(bbView.x * 0.6, 1.0, bbView.y * 0.6));`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(-bbView.y, 0.0, bbView.x) * position.x * card.x + vec3(0.0, position.y * card.y, 0.0);`,
      )
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = cell.xy + uv * cell.zw;`);
  };
  m.customProgramCacheKey = () => 'impostor-v1';
  return m;
}
