/**
 * The single colour palette. Every colour in the game (meshes, shaders, lights,
 * fog, UI) is one of these tokens, or a token scaled/mixed by shading.
 * Values are sRGB hex; three.js converts them to linear when used in a Color.
 */
import * as THREE from 'three';

export const PALETTE = {
  skyTop: 0x6aa9d9,
  skyHorizon: 0xf4d3a8,
  sun: 0xfff0d2,
  shadowTint: 0x6a6fa8,
  deepWater: 0x14557a,
  shallowWater: 0x3fc7c0,
  foam: 0xf7f5ee,
  sand: 0xecd6a6,
  foliageLight: 0x96c15c,
  foliageDark: 0x3f7a46,
  rock: 0x9a948c,
  timber: 0xa0683f,
  roofRed: 0xd0573f,
  whitewash: 0xf5efe3,
  glass: 0x7fb0c8,
  ink: 0x24313f,
} as const;

export type Token = keyof typeof PALETTE;
export const TOKENS = Object.keys(PALETTE) as Token[];

const cache = new Map<Token, THREE.Color>();

/** Shared, linear-space Color for a token. Do not mutate: clone first. */
export function color(token: Token): THREE.Color {
  let c = cache.get(token);
  if (!c) {
    c = new THREE.Color(PALETTE[token]);
    cache.set(token, c);
  }
  return c;
}

/** A new linear Color: token scaled by `k` (shade) and optionally mixed toward another token. */
export function shade(token: Token, k = 1, mixWith?: Token, t = 0): THREE.Color {
  const c = color(token).clone();
  if (mixWith) c.lerp(color(mixWith), t);
  return c.multiplyScalar(k);
}

/** Expose tokens as CSS custom properties (--p-<token>) so the UI shares the palette. */
export function applyCssPalette(root: HTMLElement = document.documentElement): void {
  for (const t of TOKENS) root.style.setProperty(`--p-${t}`, `#${PALETTE[t].toString(16).padStart(6, '0')}`);
}
