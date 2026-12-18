/**
 * Height haze: air is thicker low down, so valleys and lake basins fade
 * sooner than ridgelines, and distance haze builds up with depth.
 *
 * Replaces three's fog chunks globally, so every material that uses fog
 * (terrain, packages, ocean, water) gets the same haze. The linear fog from
 * the time of day stays as a floor: fogFactor = max(linear, haze).
 *
 * Haze density at height y: D0 · exp(-y / H), integrated along the view ray.
 * D0 scales with fogFar, so the time of day still sets how far you can see.
 * Import this module before any material compiles (Game imports it first).
 */
import * as THREE from 'three';

/** Scale height of the haze, metres. */
const H = 150;
/** Optical depth at sea level over one fogFar. */
const DEPTH = 4;

THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vHazeWorld;
#endif
`;

THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // World position from view space: p = camera + R^T · v (view matrix rotation is orthonormal).
  vHazeWorld = cameraPosition + transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif
`;

THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vHazeWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;

THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    {
      vec3 ray = vHazeWorld - cameraPosition;
      float len = length( ray );
      float y0 = max( cameraPosition.y, 0.0 );
      float y1 = max( vHazeWorld.y, 0.0 );
      float dy = y1 - y0;
      float e0 = exp( - y0 / ${H.toFixed(1)} );
      // Mean density along the ray (exact integral of the exponential, safe for level rays).
      float mean = abs( dy ) < 0.5 ? e0 : ${H.toFixed(1)} * ( e0 - exp( - y1 / ${H.toFixed(1)} ) ) / dy;
      float haze = 1.0 - exp( - ${DEPTH.toFixed(2)} / fogFar * mean * len );
      fogFactor = max( fogFactor, haze );
    }
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

export const HAZE = { scaleHeight: H, depth: DEPTH };
