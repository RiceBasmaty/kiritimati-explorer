import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADE, grade } from './grading';
import { PALETTE, TOKENS } from './palette';
import { GOLDEN_HOUR, PRESETS, sunDirection } from './timeOfDay';
import { radialHeight, radialRadius } from '../kit/terrain';
import { signedDistance } from '../kit/land';

describe('palette', () => {
  it('has 12–16 named tokens with valid colours', () => {
    expect(TOKENS.length).toBeGreaterThanOrEqual(12);
    expect(TOKENS.length).toBeLessThanOrEqual(16);
    for (const t of TOKENS) expect(PALETTE[t]).toBeLessThanOrEqual(0xffffff);
  });

  it('time-of-day presets only reference palette tokens', () => {
    for (const tod of PRESETS) {
      for (const key of ['sunColor', 'hemiSky', 'hemiGround', 'skyTop', 'skyHorizon', 'shadowTint'] as const) {
        expect(TOKENS, `${tod.name}.${key}`).toContain(tod[key]);
      }
    }
  });

  it('golden hour sun is low and above the horizon', () => {
    const d = sunDirection(GOLDEN_HOUR);
    expect(d.y).toBeGreaterThan(0.1);
    expect(d.y).toBeLessThan(0.5);
    expect(d.length()).toBeCloseTo(1);
  });
});

describe('grading', () => {
  it('stays in range and lifts pure black slightly', () => {
    const [r, g, b] = grade(0, 0, 0);
    expect(r).toBeGreaterThan(0);
    expect(Math.max(r, g, b)).toBeLessThan(0.12);
    for (const v of grade(1, 1, 1)) expect(v).toBeLessThanOrEqual(1);
  });

  it('is monotonic in brightness for greys', () => {
    let last = -1;
    for (let v = 0; v <= 1; v += 0.1) {
      const [r, g, b] = grade(v, v, v, DEFAULT_GRADE);
      const L = (r + g + b) / 3;
      expect(L).toBeGreaterThan(last);
      last = L;
    }
  });
});

describe('terrain', () => {
  const profile = { radius: 24, peak: 4.5, beach: 7, wobble: 0.3, reefOffset: 20, reefDepth: 0.35, seed: 3 };
  const h = radialHeight(profile);

  it('is land inside the radius and sea outside', () => {
    expect(h(0, 0)).toBeGreaterThan(2);
    const r = radialRadius(profile, 0);
    expect(h(r + 6, 0)).toBeLessThan(0);
  });

  it('has a shallow reef crest offshore and deep water beyond it', () => {
    const r = radialRadius(profile, 0);
    const crest = h(r + profile.reefOffset, 0);
    expect(crest).toBeGreaterThan(-1);
    expect(crest).toBeLessThan(0);
    expect(h(r + profile.reefOffset + 25, 0)).toBeLessThan(-8);
  });

  it('signed distance is positive on land, negative at sea', () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]] as const;
    expect(signedDistance(5, 5, [square])).toBeCloseTo(5);
    expect(signedDistance(15, 5, [square])).toBeCloseTo(-5);
  });
});
