/**
 * Stylised low-poly water.
 * - Vertex: sums Gerstner waves (same maths as waves.ts).
 * - Fragment: faceted normals from screen-space derivatives (the flat-shaded
 *   look without duplicating vertices), depth-ish colour ramp, turquoise
 *   shallows around islands, fresnel sky tint, sun glints, crest foam, fog.
 */
export const MAX_WAVES = 4;
export const MAX_SHALLOWS = 8;

export const oceanVertexShader = /* glsl */ `
#define MAX_WAVES ${MAX_WAVES}
uniform int uWaveCount;
uniform float uAmplitude;
// xy = direction, z = wavenumber k, w = base amplitude
uniform vec4 uWaves[MAX_WAVES];
// Per-wave temporal phase (k * speed * t) mod 2π, computed on the CPU in
// double precision so float32 never loses accuracy in long sessions.
uniform float uPhases[MAX_WAVES];
// Point where waves are exact (the boat). Short waves fade out with distance
// from it: they would alias on the coarser far grid, and the CPU buoyancy
// (evaluated at the boat) stays in exact agreement with what is drawn.
uniform vec2 uFocus;

varying vec3 vWorldPos;

#include <fog_pars_vertex>

void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 disp = vec3(0.0);
  float dist = distance(p.xz, uFocus);
  for (int i = 0; i < MAX_WAVES; i++) {
    if (i >= uWaveCount) break;
    vec4 w = uWaves[i];
    float wavelength = 6.2831853 / w.z;
    float lod = 1.0 - smoothstep(wavelength * 7.0, wavelength * 16.0, dist);
    float a = w.w * uAmplitude * lod;
    float f = w.z * dot(w.xy, p.xz) - uPhases[i];
    float c = cos(f);
    disp.x += w.x * a * c;
    disp.z += w.y * a * c;
    disp.y += a * sin(f);
  }
  p += disp;
  vWorldPos = p;
  vec4 mvPosition = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const oceanFragmentShader = /* glsl */ `
#define MAX_SHALLOWS ${MAX_SHALLOWS}
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uSky;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uAmpTotal;
// xy = centre, z = radius of the shallow lagoon tint
uniform vec3 uShallows[MAX_SHALLOWS];
uniform int uShallowCount;
uniform vec2 uFocus;

varying vec3 vWorldPos;

#include <common>
#include <fog_pars_fragment>

void main() {
  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  if (n.y < 0.0) n = -n;
  vec3 V = normalize(cameraPosition - vWorldPos);

  float shallow = 0.0;
  float shore = 0.0;
  for (int i = 0; i < MAX_SHALLOWS; i++) {
    if (i >= uShallowCount) break;
    vec3 s = uShallows[i];
    float d = distance(vWorldPos.xz, s.xy) / s.z;
    shallow = max(shallow, 1.0 - smoothstep(0.45, 1.0, d));
    shore = max(shore, 1.0 - smoothstep(0.0, 0.06, abs(d - 0.42)));
  }

  float crest = vWorldPos.y / max(uAmpTotal, 0.001);
  vec3 col = mix(uDeep, uMid, smoothstep(-0.7, 0.9, crest));
  col = mix(col, uShallow, shallow * 0.8);

  float diffuse = clamp(dot(n, uSunDir), 0.0, 1.0);
  col *= 0.62 + 0.48 * diffuse;

  float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 4.0);
  col = mix(col, uSky, fres * 0.32);

  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(n, H), 0.0), 320.0);
  col += uSunColor * spec * 0.55;

  // Crest foam only near the boat: far away it reads as noise, not foam.
  float near = 1.0 - smoothstep(60.0, 220.0, distance(vWorldPos.xz, uFocus));
  float foam = smoothstep(0.82, 1.0, crest) * 0.35 * near + shore * 0.7;
  col = mix(col, uFoam, clamp(foam, 0.0, 1.0));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;
