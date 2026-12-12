/**
 * Canonical real-world sizes, in metres. The game world is 1:1 (one unit = one metre)
 * on every island and in every port zone, so models, props and procedural buildings
 * are sized from these numbers, and `scale.test.ts` checks the models against them.
 *
 * All values are typical figures, not survey data.
 */
export interface Range {
  min: number;
  max: number;
}

export const SCALE = {
  /** Small cruising sailboat like the player's: length overall. // VERIFY */
  boatLength: { min: 8, max: 10 } as Range,
  /** Adult standing height. // VERIFY */
  person: 1.7,
  /** Standard door height. // VERIFY */
  door: 2.1,
  /** Floor-to-floor height of one storey. // VERIFY */
  storey: { min: 3.0, max: 3.2 } as Range,
  /** One traffic lane. // VERIFY */
  lane: 3.5,
  /** Mature coconut palm (Cocos nucifera). // VERIFY */
  coconutPalm: { min: 10, max: 20 } as Range,
  /** Norfolk Island pine (Araucaria heterophylla), mature, up to. // VERIFY */
  norfolkPine: { min: 25, max: 50 } as Range,
} as const;

/** Mid-point of a range. */
export const mid = (r: Range): number => (r.min + r.max) / 2;

/** Height of a building with n storeys (ground floor slightly taller). */
export function storeysToHeight(n: number): number {
  return Math.max(1, n) * mid(SCALE.storey) + 0.4;
}

/** Storey count for a building of the given height (at least one). */
export function heightToStoreys(h: number): number {
  return Math.max(1, Math.round((h - 0.4) / mid(SCALE.storey)));
}

export function inRange(v: number, r: Range, tolerance = 0): boolean {
  return v >= r.min * (1 - tolerance) && v <= r.max * (1 + tolerance);
}
