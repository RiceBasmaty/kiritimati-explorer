/**
 * The game's colour palette. Warm late-afternoon Pacific light.
 * Every material and shader colour comes from here, so a re-grade is one file.
 */
export const PALETTE = {
  // Sky & atmosphere
  skyZenith: 0x4f8fc9,
  skyHorizon: 0xf3d3ae,
  sunGlow: 0xffd49a,
  sun: 0xfff1d6,
  fog: 0xe9cfb2,

  // Water
  waterDeep: 0x0f4c6e,
  waterMid: 0x1f7a91,
  waterShallow: 0x3cc4be,
  foam: 0xf6f1e4,

  // Land
  grass: 0x7fa35a,
  grassDark: 0x5d8446,
  sand: 0xe8d3a3,
  sandstone: 0xd2a36c,
  rock: 0x8f8a80,

  // Wood & fabric
  hull: 0x8a5a36,
  hullDark: 0x5e3b22,
  deck: 0xc89a66,
  sail: 0xf4ead5,
  rope: 0xb99a6b,
  accent: 0xe0694a,

  // Built environment
  concrete: 0xd8d2c6,
  steel: 0x7f8a90,
  roofRed: 0xb5553c,
  white: 0xf7f3ea,
  glass: 0x8fb4c8,
  foliage: 0x4f7d3e,
  trunk: 0x7a5a3a,
} as const;

export type PaletteKey = keyof typeof PALETTE;
