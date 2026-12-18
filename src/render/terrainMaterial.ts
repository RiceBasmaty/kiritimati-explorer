/**
 * The layered terrain material. One Lambert material per landscape palette, patched to:
 *
 *  - geomorph: each vertex eases towards the next coarser detail's height as it nears the
 *    edge of its detail ring, so tiles never pop when they swap;
 *  - paint the ground from layers: lush and dry grass, tussock, dirt, scree, rock, shore
 *    gravel, mud, sand and wet sand, snow; blended by slope, height, moisture, sun aspect
 *    and noise at three sizes (km patches, 10–50 m patches, fine detail near the camera);
 *  - paint main roads (asphalt with gravel shoulders) and tracks (two wheel ruts, grass in
 *    the middle) from signed distances, anti-aliased, so there is no separate strip to flicker;
 *  - shade smooth, but faceted on rock and cliffs.
 *
 * The detail texture is generated here at start-up (0 bytes downloaded, 256 KB on the GPU):
 * see CREDITS.md.
 */
import * as THREE from 'three';
import { COLOUR_KEYS, type TerrainPalette } from '../palettes';

/** Node spacings the terrain uses (2…64 m), as shader slots: slot = log2(step) − 1. */
const SLOTS = 6;

export const terrainUniforms = {
  /** Where detail is centred (render space x/z): the player. */
  uLodCenter: { value: new THREE.Vector2() },
  /** Per slot: distance (m) at which that detail must look like the next coarser one. */
  uLodR: { value: new Array<number>(SLOTS).fill(1e9) },
  uDetail: { value: detailTexture() },
};

/** Tell the shader where each detail ends: [radius, step] pairs from the streamer's LOD table. */
export function setLodRanges(lods: ReadonlyArray<readonly [number, number, ...number[]]>): void {
  const r = terrainUniforms.uLodR.value;
  for (const [radius, step] of lods) {
    const slot = Math.round(Math.log2(step)) - 1;
    if (slot >= 0 && slot < SLOTS) r[slot] = Number.isFinite(radius) ? radius : 1e9;
  }
}

const cache = new Map<string, THREE.MeshLambertMaterial>();

export function terrainMaterial(p: TerrainPalette): THREE.MeshLambertMaterial {
  let m = cache.get(p.name);
  if (m) return m;
  m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.name = `terrain:${p.name}`;
  const own = {
    uPal: { value: COLOUR_KEYS.map((k) => new THREE.Color(p[k])) },
    uDryness: { value: p.dryness },
    uTussock: { value: new THREE.Vector2(p.tussockFrom, p.tussockTo) },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX_MORPH);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', FRAGMENT_ALBEDO)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAGMENT_FACETS}`);
  };
  m.customProgramCacheKey = () => 'terrain-v1';
  cache.set(p.name, m);
  return m;
}

let depth: THREE.MeshDepthMaterial | null = null;

/** Shadow-caster material for terrain tiles: the same geomorph, so casters and receivers agree. */
export function terrainDepthMaterial(): THREE.MeshDepthMaterial {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial();
  depth.name = 'terrain-depth';
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 morph;\nuniform vec2 uLodCenter;\nuniform float uLodR[${SLOTS}];`)
      .replace('#include <begin_vertex>', MORPH);
  };
  depth.customProgramCacheKey = () => 'terrain-depth-v1';
  return depth;
}

const VERTEX_PARS = /* glsl */ `
attribute vec2 morph;
attribute vec4 ground;
attribute vec4 shore;
attribute vec4 paint;
uniform vec2 uLodCenter;
uniform float uLodR[${SLOTS}];
varying vec2 vLocal;
varying float vH;
varying vec4 vGround;
varying vec4 vShore;
varying vec2 vPaint;
varying vec2 vPaintAbs;
varying vec3 vUp;
`;

const MORPH = /* glsl */ `
vec3 transformed = vec3(position);
{
  vec4 wp0 = modelMatrix * vec4(position, 1.0);
  int slot = clamp(int(log2(morph.y) + 0.5) - 1, 0, ${SLOTS - 1});
  float r = uLodR[slot];
  float k = smoothstep(r * 0.6, r * 0.95, distance(wp0.xz, uLodCenter));
  transformed.y = mix(position.y, morph.x, k);
}
`;

const VERTEX_MORPH = /* glsl */ `${MORPH}
vLocal = position.xz;
vH = transformed.y;
vGround = ground;
vShore = shore;
// Signed distance, unless the plain distance says this is only the line between two roads.
vPaint = paint.xy;
vPaintAbs = paint.zw - 0.75 * morph.y;
vUp = normal;
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uDetail;
uniform vec3 uPal[${COLOUR_KEYS.length}];
uniform float uDryness;
uniform vec2 uTussock;
varying vec2 vLocal;
varying float vH;
varying vec4 vGround;
varying vec4 vShore;
varying vec2 vPaint;
varying vec2 vPaintAbs;
varying vec3 vUp;
`;

// Palette slots, in COLOUR_KEYS order.
const P = Object.fromEntries(COLOUR_KEYS.map((k, i) => [k, `uPal[${i}]`])) as Record<(typeof COLOUR_KEYS)[number], string>;

const FRAGMENT_ALBEDO = /* glsl */ `
float tRock = 0.0;
{
  float dist = length(vViewPosition);
  vec2 p = vLocal;
  vec4 nK = texture(uDetail, p / 1100.0);          // km patches
  vec4 nM = texture(uDetail, p / 47.0);            // 10–50 m patches
  vec4 nM2 = texture(uDetail, p / 13.0 + 0.37);
  float near = 1.0 - smoothstep(30.0, 110.0, dist);
  vec4 nF = mix(vec4(0.5), texture(uDetail, p / 2.3), near);   // fine detail near the camera
  vec4 nF2 = mix(vec4(0.5), texture(uDetail, p / 0.7), near);
  vec3 up = normalize(vUp);
  float slope = 1.0 - up.y;                         // 0 flat, 0.18 ≈ 35°, 0.29 ≈ 45°
  float moist = vGround.z;
  // Sunny slopes face north in the southern hemisphere (−z): drier there.
  float aspect = clamp(-up.z * 3.0, -1.0, 1.0) * smoothstep(0.02, 0.1, slope);

  float dry = clamp(uDryness + (0.35 - moist) * 0.8 + (nK.a - 0.5) * 1.2 + (nM.a - 0.5) * 0.5 + aspect * 0.15, 0.0, 1.0);
  vec3 grass = mix(${P.lushGrass}, ${P.dryGrass}, smoothstep(0.2, 0.8, dry));
  float tus = smoothstep(uTussock.x, uTussock.y, vH + (nM.a - 0.5) * 24.0) * (0.55 + 0.45 * nM2.b) * (1.0 - moist * 0.6);
  grass = mix(grass, ${P.tussock}, clamp(tus, 0.0, 1.0));
  grass *= 0.9 + 0.2 * nF.g;

  float dirt = smoothstep(0.64, 0.8, nM2.a) * smoothstep(0.35, 0.65, nM.b) * (1.0 - moist) * 0.55;
  vec3 col = mix(grass, ${P.dirt} * (0.9 + 0.2 * nF.r), dirt);

  float mtn = smoothstep(0.05, 0.4, vShore.w);
  float scree = smoothstep(0.08, 0.16, slope + (nM.b - 0.5) * 0.04) * mtn;
  tRock = max(smoothstep(0.17, 0.27, slope + (nM.r - 0.5) * 0.07), vShore.z * smoothstep(0.04, 0.12, slope));
  col = mix(col, ${P.scree} * (0.88 + 0.24 * nF.b), scree * 0.85);
  col = mix(col, ${P.rock} * (0.8 + 0.32 * nM.r) * (0.9 + 0.2 * nF.r), tRock);

  col = mix(col, ${P.gravel} * (0.84 + 0.3 * nF.b), vShore.x);
  col = mix(col, ${P.mud} * (0.9 + 0.2 * nF.r), vShore.y * 0.9);

  float wet = 1.0 - smoothstep(0.2, 0.7, vH);
  vec3 sandC = mix(${P.sand} * (0.94 + 0.1 * nF.r), ${P.wetSand}, wet);
  sandC *= vH < 0.0 ? 0.86 : 1.0;
  col = mix(col, sandC, vGround.x);

  float snow = vGround.y * (1.0 - smoothstep(0.3, 0.45, slope));
  snow = smoothstep(0.3, 0.7, snow + (nM.a - 0.5) * 0.5);
  col = mix(col, ${P.snow} * (0.95 + 0.05 * nF.r), snow);

  // Main road: asphalt 7 m wide, gravel shoulders, soft anti-aliased edges.
  float rd = max(abs(vPaint.x), vPaintAbs.x);
  float aa = fwidth(vPaint.x) + 0.08;
  float roadM = 1.0 - smoothstep(3.3 - aa, 3.6 + aa, rd);
  float shoulder = (1.0 - smoothstep(3.6, 4.9 + aa, rd)) * (1.0 - roadM);
  col = mix(col, ${P.gravel} * (0.85 + 0.25 * nF.b), shoulder * 0.75);
  col = mix(col, ${P.road} * (0.9 + 0.16 * nF2.r) * (0.95 + 0.1 * nM.r), roadM);

  // Track: two wheel ruts, grass in the middle.
  float td = max(abs(vPaint.y), vPaintAbs.y);
  float ta = fwidth(vPaint.y) + 0.05;
  float trackM = (1.0 - smoothstep(1.5 - ta, 1.95 + ta, td)) * (1.0 - roadM);
  float rut = 1.0 - smoothstep(0.2, 0.42 + ta, abs(td - 0.85));
  vec3 trackC = mix(mix(grass, ${P.dryGrass}, 0.35), ${P.track} * (0.85 + 0.3 * nF.r), max(rut, 0.25));
  col = mix(col, trackC, trackM);

  col *= mix(1.0, vGround.w, 0.9);
  diffuseColor.rgb *= col;
}
`;

// Rock and cliffs shade with their facets; everything else stays smooth.
const FRAGMENT_FACETS = /* glsl */ `
{
  vec3 facet = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  normal = normalize(mix(normal, facet, tRock * 0.8));
}
`;

/**
 * Tileable detail noise, 256² RGBA, made here (no download):
 *   r  fine grain        g  grass streaks (stretched)
 *   b  pebbles (cells)   a  soft blotches
 */
function detailTexture(): THREE.DataTexture {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  let seed = 1234567;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const lattice = (period: number): Float32Array => Float32Array.from({ length: period * period }, rnd);
  const value = (L: Float32Array, period: number, x: number, y: number): number => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const g = (i: number, j: number): number => L[(((j % period) + period) % period) * period + (((i % period) + period) % period)]!;
    const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), d = g(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (periods: number[], x: number, y: number): number => {
    let s = 0, w = 0, amp = 1;
    for (const per of periods) {
      const L = lattices.get(per)!;
      s += value(L, per, (x / S) * per, (y / S) * per) * amp;
      w += amp;
      amp *= 0.5;
    }
    return s / w;
  };
  const lattices = new Map<number, Float32Array>();
  for (const per of [4, 8, 16, 32, 64, 128]) lattices.set(per, lattice(per));
  const streak = lattice(64);
  // Pebbles: jittered cell points, distance to the nearest.
  const C = 24, pts: Array<[number, number]> = [];
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) pts.push([((i + rnd()) / C) * S, ((j + rnd()) / C) * S]);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const r = fbm([32, 64, 128], x, y);
      const g = value(streak, 64, (x / S) * 64, (y / S) * 8) * 0.6 + value(streak, 64, (x / S) * 64 + 7, (y / S) * 16) * 0.4;
      const ci = Math.floor((x / S) * C), cj = Math.floor((y / S) * C);
      let best = Infinity;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = (ci + di + C) % C, jj = (cj + dj + C) % C;
          const [px, py] = pts[jj * C + ii]!;
          let dx = Math.abs(px - x), dy = Math.abs(py - y);
          dx = Math.min(dx, S - dx);
          dy = Math.min(dy, S - dy);
          best = Math.min(best, Math.hypot(dx, dy));
        }
      const b = Math.min(1, best / ((S / C) * 0.75));
      const a = fbm([4, 8, 16], x, y);
      data.set([r * 255, g * 255, (1 - b) * 255, a * 255], (y * S + x) * 4);
    }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
