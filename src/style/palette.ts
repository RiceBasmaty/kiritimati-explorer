/**
 * The single colour palette. Every colour in the game (meshes, shaders, lights,
 * fog, UI) is one of these tokens, or a token scaled/mixed by shading.
 * Values are sRGB hex; three.js converts them to linear when used in a Color.
 */
import * as THREE from 'three';

export const PALETTE = {
  skyTop: 0x7fc4ea,
  skyHorizon: 0xf6e7cc,
  sun: 0xfff3dc,
  shadowTint: 0x8e88c8,
  deepWater: 0x1f8098,
  shallowWater: 0x86e2cc,
  foam: 0xfbfaf4,
  sand: 0xf2e3c2,
  foliageLight: 0xa9cf68,
  foliageDark: 0x4e8c5c,
  rock: 0xa79f9b,
  timber: 0xb0744a,
  roofRed: 0xe46a52,
  whitewash: 0xf8f2e6,
  glass: 0x8cc2d6,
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
