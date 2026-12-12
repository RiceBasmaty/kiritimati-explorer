/**
 * Adaptive quality.
 *
 * Watches frame times and steps quality down when frames are consistently
 * slow, and back up (more cautiously) when there is plenty of headroom.
 * Pure logic with no DOM/three access, so it is unit-tested.
 */

export interface QualityLevel {
  readonly name: 'low' | 'medium' | 'high';
  /** Upper bound on renderer pixel ratio (actual = min(devicePixelRatio, this)). */
  readonly maxPixelRatio: number;
  /** Number of Gerstner waves summed in the ocean shader. */
  readonly waveCount: number;
  /** Ocean grid segments per side. */
  readonly oceanSegments: number;
  /** MSAA samples in the post-processing buffers (0 = off). */
  readonly msaa: number;
  /** Shadow map resolution (0 = shadows off). */
  readonly shadowMapSize: number;
  readonly bloom: boolean;
  /** Multiplier on per-object cull distances (vegetation, city chunks). */
  readonly detailDistance: number;
  /** Cloud layers in the sky shader (1–3). */
  readonly cloudLayers: number;
  /** Seabed height map resolution. */
  readonly seabedResolution: number;
}

export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { name: 'low', maxPixelRatio: 0.85, waveCount: 3, oceanSegments: 128, msaa: 0, shadowMapSize: 0, bloom: false, detailDistance: 0.5, cloudLayers: 1, seabedResolution: 512 },
  { name: 'medium', maxPixelRatio: 1.25, waveCount: 4, oceanSegments: 176, msaa: 0, shadowMapSize: 1024, bloom: true, detailDistance: 0.75, cloudLayers: 2, seabedResolution: 512 },
  { name: 'high', maxPixelRatio: 2, waveCount: 4, oceanSegments: 224, msaa: 4, shadowMapSize: 2048, bloom: true, detailDistance: 1, cloudLayers: 3, seabedResolution: 1024 },
];

export interface AdaptiveQualityOptions {
  /** Average frame time above which we degrade (ms). ~45 fps. */
  degradeAboveMs: number;
  /** Average frame time below which we may upgrade (ms). ~80 fps. */
  upgradeBelowMs: number;
  /** Seconds a condition must hold before acting. */
  degradeAfterS: number;
  upgradeAfterS: number;
  /** Seconds to ignore after any change (shader recompiles cause a spike). */
  settleS: number;
}

const DEFAULTS: AdaptiveQualityOptions = {
  degradeAboveMs: 22,
  upgradeBelowMs: 12.5,
  degradeAfterS: 2,
  upgradeAfterS: 8,
  settleS: 3,
};

export class AdaptiveQuality {
  private index: number;
  private avgMs = 16.7;
  private slowFor = 0;
  private fastFor = 0;
  private settle = 0;
  private readonly opts: AdaptiveQualityOptions;
  /** Highest level we may auto-upgrade to. Lowered on every degrade to stop oscillation. */
  private ceiling: number;
  locked = false;

  constructor(
    startIndex = QUALITY_LEVELS.length - 1,
    opts: Partial<AdaptiveQualityOptions> = {},
  ) {
    this.index = startIndex;
    this.ceiling = QUALITY_LEVELS.length - 1;
    this.opts = { ...DEFAULTS, ...opts };
    this.settle = this.opts.settleS;
  }

  get level(): QualityLevel {
    return QUALITY_LEVELS[this.index]!;
  }

  get levelIndex(): number {
    return this.index;
  }

  get averageFrameMs(): number {
    return this.avgMs;
  }

  set(index: number): QualityLevel {
    this.index = Math.max(0, Math.min(QUALITY_LEVELS.length - 1, index));
    this.resetTimers();
    return this.level;
  }

  /**
   * Feed one frame's duration. Returns the new level if it changed, else null.
   */
  sample(frameSeconds: number): QualityLevel | null {
    const ms = frameSeconds * 1000;
    // Exponential moving average with ~0.5 s memory at 60 fps.
    this.avgMs += (ms - this.avgMs) * 0.05;

    if (this.locked) return null;
    if (this.settle > 0) {
      this.settle -= frameSeconds;
      return null;
    }

    if (this.avgMs > this.opts.degradeAboveMs) {
      this.slowFor += frameSeconds;
      this.fastFor = 0;
    } else if (this.avgMs < this.opts.upgradeBelowMs) {
      this.fastFor += frameSeconds;
      this.slowFor = 0;
    } else {
      this.slowFor = 0;
      this.fastFor = 0;
    }

    if (this.slowFor >= this.opts.degradeAfterS && this.index > 0) {
      // A level that proved too slow is never auto-selected again this session.
      this.index--;
      this.ceiling = this.index;
      this.resetTimers();
      return this.level;
    }
    if (this.fastFor >= this.opts.upgradeAfterS && this.index < this.ceiling) {
      this.index++;
      this.resetTimers();
      return this.level;
    }
    return null;
  }

  private resetTimers(): void {
    this.slowFor = 0;
    this.fastFor = 0;
    this.settle = this.opts.settleS;
  }
}
