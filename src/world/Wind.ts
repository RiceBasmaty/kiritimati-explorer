/**
 * Trade-wind model: SE trades south of the equator, NE trades north of it, with slow drift in direction,
 * gentle gusts, and mild spatial variation. Deterministic for a given time and
 * position, so it never needs to be saved and is trivially testable.
 */
import { WIND } from '../config';
import { DEG, lerp, noise1D, smoothstep } from '../core/math';

export interface WindSample {
  /** Meteorological bearing the wind comes FROM, radians (0 = from north). */
  from: number;
  /** Normalised strength (1 = steady trade wind). */
  strength: number;
  /** Unit vector the air is moving TOWARDS, world x/z. */
  dirX: number;
  dirZ: number;
}

export interface WindConfig {
  southFromDeg: number;
  northFromDeg: number;
  equatorZ: number;
  equatorBlend: number;
  variationDeg: number;
  variationPeriodS: number;
  baseStrength: number;
  gustAmplitude: number;
  gustPeriodS: number;
  spatialScale: number;
}

const DEFAULT_CONFIG: WindConfig = {
  southFromDeg: WIND.SOUTH_FROM_DEG,
  northFromDeg: WIND.NORTH_FROM_DEG,
  equatorZ: WIND.EQUATOR_Z,
  equatorBlend: WIND.EQUATOR_BLEND,
  variationDeg: WIND.VARIATION_DEG,
  variationPeriodS: WIND.VARIATION_PERIOD_S,
  baseStrength: WIND.BASE_STRENGTH,
  gustAmplitude: WIND.GUST_AMPLITUDE,
  gustPeriodS: WIND.GUST_PERIOD_S,
  spatialScale: WIND.SPATIAL_SCALE,
};

export class Wind {
  readonly config: WindConfig;

  constructor(config: Partial<WindConfig> = {}, private readonly seed = 7) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  sample(time: number, x = 0, z = 0, out: WindSample = { from: 0, strength: 0, dirX: 0, dirZ: 0 }): WindSample {
    const c = this.config;
    const temporal = noise1D(time / c.variationPeriodS, this.seed);
    const spatial = noise1D((x * 0.7 + z * 0.3) / c.spatialScale, this.seed + 3);
    // -z is north: north of the equator means z < equatorZ.
    const north = smoothstep(c.equatorZ + c.equatorBlend, c.equatorZ - c.equatorBlend, z);
    const base = lerp(c.southFromDeg, c.northFromDeg, north);
    const from = (base + (temporal * 0.75 + spatial * 0.25) * c.variationDeg) * DEG;

    const gust = noise1D(time / c.gustPeriodS, this.seed + 11) * 0.7 + noise1D(time / (c.gustPeriodS * 0.37), this.seed + 19) * 0.3;
    const strength = Math.max(0.2, c.baseStrength + gust * c.gustAmplitude);

    out.from = from;
    out.strength = strength;
    // Air moves opposite to where it comes from. Heading convention: (sin h, -cos h).
    out.dirX = -Math.sin(from);
    out.dirZ = Math.cos(from);
    return out;
  }

  /**
   * Wind turned off (player setting): a steady breeze that always comes over
   * the stern quarter, so the boat sails at full speed wherever it is steered:
   * no tacking, no being stuck head to wind, no gusts.
   */
  static calm(heading: number, out: WindSample): WindSample {
    out.from = heading + CALM_ANGLE;
    out.strength = 1;
    out.dirX = -Math.sin(out.from);
    out.dirZ = Math.cos(out.from);
    return out;
  }
}

/** True wind angle of the calm breeze: a broad reach, the polar's best point of sail. */
const CALM_ANGLE = 110 * DEG;
