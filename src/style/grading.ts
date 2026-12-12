/**
 * Colour grading LUT, generated procedurally (no image asset): gentle S-curve,
 * slightly lifted blacks for a soft "printed" look, a touch more saturation,
 * and split toning (cool shadow tint, warm sun highlights) from the palette.
 */
import { LookupTexture } from 'postprocessing';
import { PALETTE } from './palette';

const hexToRgb = (hex: number): [number, number, number] => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

export interface GradeOptions {
  contrast: number;
  saturation: number;
  lift: number;
  shadowTint: number;
  highlightWarmth: number;
}

export const DEFAULT_GRADE: GradeOptions = { contrast: 0.98, saturation: 1.12, lift: 0.05, shadowTint: 0.09, highlightWarmth: 0.06 };

/** Grade one sRGB colour (0–1). Exported for tests. */
export function grade(r: number, g: number, b: number, o: GradeOptions = DEFAULT_GRADE): [number, number, number] {
  const shadow = hexToRgb(PALETTE.shadowTint);
  const warm = hexToRgb(PALETTE.sun);
  let c: [number, number, number] = [r, g, b];
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  c = c.map((v) => L + (v - L) * o.saturation) as [number, number, number];
  c = c.map((v) => (v - 0.5) * o.contrast + 0.5) as [number, number, number];
  const sw = (1 - L) ** 2 * o.shadowTint;
  const hw = L * L * o.highlightWarmth;
  c = c.map((v, i) => v + (shadow[i]! - 0.5) * sw + (warm[i]! - 0.5) * hw) as [number, number, number];
  // Clamp first, then lift, so contrast cannot cancel the lifted blacks.
  return c.map((v) => Math.min(1, Math.max(0, v)) * (1 - o.lift) + o.lift) as [number, number, number];
}

export function createGradingLut(size = 32, o: GradeOptions = DEFAULT_GRADE): LookupTexture {
  const lut = LookupTexture.createNeutral(size);
  const data = lut.image.data as Float32Array;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = grade(data[i]!, data[i + 1]!, data[i + 2]!, o);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  lut.needsUpdate = true;
  lut.name = 'pacific-grade';
  return lut;
}
