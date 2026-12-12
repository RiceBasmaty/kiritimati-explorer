/**
 * Stylised ocean shader.
 * Vertex: Gerstner waves (same maths as waves.ts) with distance LOD, plus an
 *   analytic smooth normal for sun glints.
 * Fragment: faceted diffuse (low-poly look), depth-based colour from the
 *   seabed map (turquoise shallows → deep blue), animated shore foam line,
 *   reef surf, sun glint streak, fresnel sky tint, horizon haze, receives
 *   shadows, fog.
 */
import { SEABED_MIN, SEABED_RANGE } from './SeabedMap';

export const MAX_WAVES = 4;

export const oceanVertexShader = /* glsl */ `
#define MAX_WAVES ${MAX_WAVES}
uniform int uWaveCount;
uniform float uAmplitude;
uniform vec4 uWaves[MAX_WAVES];   // xy = direction, z = k, w = amplitude
uniform float uPhases[MAX_WAVES]; // k·speed·t mod 2π (CPU, double precision)
uniform vec2 uFocus;

varying vec3 vWorldPos;
varying vec3 vSmoothNormal;

#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>

void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 disp = vec3(0.0);
  vec3 n = vec3(0.0, 1.0, 0.0);
  float dist = distance(p.xz, uFocus);
  for (int i = 0; i < MAX_WAVES; i++) {
    if (i >= uWaveCount) break;
    vec4 w = uWaves[i];
    float wavelength = 6.2831853 / w.z;
    float lod = 1.0 - smoothstep(wavelength * 7.0, wavelength * 16.0, dist);
    float a = w.w * uAmplitude * lod;
    float f = w.z * dot(w.xy, p.xz) - uPhases[i];
    float c = cos(f), s = sin(f);
    disp.x += w.x * a * c;
    disp.z += w.y * a * c;
    disp.y += a * s;
    float wa = w.z * a;
    n.x -= w.x * wa * c;
    n.z -= w.y * wa * c;
    n.y -= wa * s * 0.5;
  }
  p += disp;
  vWorldPos = p;
  vSmoothNormal = normalize(n);

  vec4 worldPosition = vec4(p, 1.0);
  vec4 mvPosition = viewMatrix * worldPosition;
  vec3 transformedNormal = normalMatrix * vec3(0.0, 1.0, 0.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
  #include <fog_vertex>
}
`;

export const oceanFragmentShader = /* glsl */ `
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSand;
uniform vec3 uFoam;
uniform vec3 uSky;
uniform vec3 uSkyTop;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uShadowTint;
uniform float uAmpTotal;
uniform float uTime;
uniform vec2 uFocus;
uniform sampler2D uSeabed;
uniform vec2 uSeabedCenter;
uniform float uSeabedSize;

varying vec3 vWorldPos;
varying vec3 vSmoothNormal;

#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

float seabedHeight(vec2 xz) {
  vec2 uv = vec2(0.5 + (xz.x - uSeabedCenter.x) / uSeabedSize, 0.5 - (xz.y - uSeabedCenter.y) / uSeabedSize);
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return ${SEABED_MIN.toFixed(1)};
  return texture2D(uSeabed, uv).r * ${SEABED_RANGE.toFixed(1)} + (${SEABED_MIN.toFixed(1)});
}

void main() {
  vec3 facet = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  if (facet.y < 0.0) facet = -facet;
  vec3 V = normalize(cameraPosition - vWorldPos);
  float camDist = length(cameraPosition - vWorldPos);
  // Soft, readable water (cosy look): mostly the smooth wave normal, with only a
  // hint of the grid's facets at range so the swell still reads.
  facet = normalize(mix(normalize(vSmoothNormal), facet, 0.22 * smoothstep(30.0, 400.0, camDist)));

  // --- Depth-based colour
  float bed = seabedHeight(vWorldPos.xz);
  float depth = max(vWorldPos.y - bed, 0.0);
  float shallow = 1.0 - smoothstep(0.4, 11.0, depth);
  vec3 col = mix(uDeep, uShallow, shallow);
  col = mix(col, uSand * 1.05, (1.0 - smoothstep(0.0, 1.1, depth)) * 0.55); // sandy see-through edge
  float crest = vWorldPos.y / max(uAmpTotal, 0.001);
  col *= 0.9 + 0.16 * smoothstep(-0.8, 1.0, crest);

  // --- Faceted diffuse + shadows (cool tint where shaded)
  float diffuse = clamp(dot(facet, uSunDir), 0.0, 1.0);
  float shadow = getShadowMask();
  float lightAmt = diffuse * shadow;
  col *= 0.86 + 0.22 * lightAmt;
  col = mix(col * uShadowTint * 1.6, col, 0.55 + 0.45 * shadow);

  // --- Stylised ripple lines: short, sparse thin contours of slow noise, broken up by a
  // second mask so only a few dashes show near the camera (Dredge/SandWitch style).
  vec2 rp = vWorldPos.xz * vec2(0.16, 0.34) + uTime * vec2(0.05, 0.09);
  float rn = vnoise(rp);
  float mask = smoothstep(0.62, 0.8, vnoise(vWorldPos.xz * 0.05 - uTime * 0.03));
  float ripple = (1.0 - smoothstep(0.0, 0.035, abs(rn - 0.5))) * mask * (1.0 - smoothstep(15.0, 90.0, camDist));
  col = mix(col, uFoam, ripple * 0.45 * (0.4 + 0.6 * shadow));

  // --- Fresnel sky reflection (subtle; strong values smear in top-down views)
  float fres = pow(1.0 - clamp(dot(facet, V), 0.0, 1.0), 5.0);
  col = mix(col, mix(uSky, uSkyTop, 0.35), fres * 0.4);

  // --- Sun glint streak from the smooth normal plus fine sparkle
  vec2 sp = vWorldPos.xz * 0.9 + uTime * vec2(0.3, -0.2);
  vec3 ns = normalize(vSmoothNormal + vec3(vnoise(sp) - 0.5, 0.0, vnoise(sp + 31.0) - 0.5) * 0.18);
  vec3 R = reflect(-V, ns);
  float sd = max(dot(R, uSunDir), 0.0);
  float glint = pow(sd, 900.0) * 6.0 + pow(sd, 90.0) * 0.35;
  col += uSunColor * glint * shadow * (1.0 - smoothstep(2000.0, 6000.0, camDist) * 0.6);

  // --- Foam: shore line, reef surf, crests near the boat
  float n1 = vnoise(vWorldPos.xz * 0.35 + uTime * 0.25);
  float n2 = vnoise(vWorldPos.xz * 1.1 - uTime * 0.4);
  float shore = 1.0 - smoothstep(0.05, 0.45 + n1 * 0.35, depth);
  float wash = smoothstep(0.72, 0.95, sin(depth * 4.0 - uTime * 1.6 + n1 * 3.0)) * (1.0 - smoothstep(0.3, 1.6, depth)) * 0.7;
  float reef = smoothstep(1.2, 0.5, depth) * step(-6.0, -depth) * (bed < -0.2 ? 1.0 : 0.0) * smoothstep(0.45, 0.7, n2) * 0.5;
  float nearBoat = 1.0 - smoothstep(60.0, 200.0, distance(vWorldPos.xz, uFocus));
  float crestFoam = smoothstep(0.86, 1.0, crest) * smoothstep(0.4, 0.7, n2) * 0.4 * nearBoat;
  float foam = clamp(max(max(shore, wash), max(reef, crestFoam)) * (0.75 + 0.25 * n2), 0.0, 1.0);
  // HDR foam (×1.5) so the shoreline catches a little bloom.
  col = mix(col, uFoam * (1.1 + 0.4 * shadow), foam);

  // --- Horizon haze toward the sky colour, ahead of the fog (metres; scaled with the fog, see timeOfDay)
  col = mix(col, uSky, smoothstep(1200.0, 7000.0, camDist) * 0.55);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;
