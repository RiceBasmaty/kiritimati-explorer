/**
 * Post-processing chain (pmndrs/postprocessing): render → [bloom] → ACES tone
 * mapping → grading LUT → vignette, merged into one effect pass.
 * Bloom uses a high luminance threshold on an HDR buffer, so only the sun disc,
 * sun glints and foam (all deliberately > 1.0) glow. Quality controls
 * multisampling and bloom; tone mapping, grading and vignette always run.
 */
import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  LUT3DEffect,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import type { QualityLevel } from '../core/Quality';
import { createGradingLut } from '../style/grading';

export class PostFX {
  readonly composer: EffectComposer;
  private effectPass: EffectPass | null = null;
  private readonly bloom: BloomEffect;
  private readonly toneMapping: ToneMappingEffect;
  private readonly lut: LUT3DEffect;
  private readonly vignette: VignetteEffect;
  private bloomOn: boolean | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    quality: QualityLevel,
  ) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: quality.msaa });
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new BloomEffect({ luminanceThreshold: 1.25, luminanceSmoothing: 0.3, intensity: 0.85, mipmapBlur: true, radius: 0.7 });
    this.toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.lut = new LUT3DEffect(createGradingLut());
    this.vignette = new VignetteEffect({ offset: 0.4, darkness: 0.28 });
    this.setQuality(quality);
  }

  setQuality(q: QualityLevel): void {
    this.composer.multisampling = q.msaa;
    if (this.bloomOn === q.bloom) return;
    this.bloomOn = q.bloom;
    if (this.effectPass) {
      this.composer.removePass(this.effectPass);
      this.effectPass.dispose();
    }
    const effects = q.bloom ? [this.bloom, this.toneMapping, this.lut, this.vignette] : [this.toneMapping, this.lut, this.vignette];
    this.effectPass = new EffectPass(this.camera, ...effects);
    this.composer.addPass(this.effectPass);
  }

  /** ACES filmic (default) or Khronos PBR Neutral, for the colour comparison (?tonemap=neutral). */
  setToneMapping(mode: 'aces' | 'neutral'): void {
    this.toneMapping.mode = mode === 'neutral' ? ToneMappingMode.NEUTRAL : ToneMappingMode.ACES_FILMIC;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h, false);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
    void this.renderer;
  }
}
