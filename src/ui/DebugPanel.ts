/**
 * Developer overlay: frame timing, renderer stats, quality controls and live
 * simulation values. Toggle with the backquote key (`) or open with ?debug.
 */
import { QUALITY_LEVELS } from '../core/Quality';
import { settings } from '../core/Settings';
import { $, el, setText } from './dom';

export interface DebugData {
  fps: number;
  frameMs: number;
  quality: string;
  auto: boolean;
  pixelRatio: number;
  drawCalls: number;
  triangles: number;
  lines: Array<[string, string]>;
}

export class DebugPanel {
  private readonly root: HTMLElement;
  private readonly stats: HTMLElement;
  private accum = 0;
  visible: boolean;

  constructor(parent: HTMLElement, onQuality: (index: number | 'auto') => void, startVisible = false) {
    this.visible = startVisible;
    this.root = el('aside', { class: 'debug-panel', 'aria-label': 'Debug panel' });
    const buttons = QUALITY_LEVELS.map((q, i) => `<button type="button" data-q="${i}">${q.name}</button>`).join('');
    this.root.innerHTML = `
      <header>Debug <span class="hint">toggle with \`</span></header>
      <div class="quality">${buttons}<button type="button" data-q="auto">auto</button></div>
      <label class="setting"><input type="checkbox" data-setting="invertLookX" /> invert drag ↔</label>
      <label class="setting"><input type="checkbox" data-setting="invertLookY" /> invert drag ↕</label>
      <label class="setting"><input type="checkbox" data-setting="minimap" /> minimap</label>
      <label class="setting"><input type="checkbox" data-setting="wind" /> wind</label>
      <pre class="stats"></pre>
    `;
    this.root.addEventListener('click', (e) => {
      const q = (e.target as HTMLElement).dataset['q'];
      if (q === undefined) return;
      onQuality(q === 'auto' ? 'auto' : Number(q));
    });
    for (const box of this.root.querySelectorAll<HTMLInputElement>('[data-setting]')) {
      const key = box.dataset['setting'] as 'invertLookX' | 'invertLookY' | 'minimap' | 'wind';
      box.checked = settings.get(key);
      box.addEventListener('change', () => settings.set(key, box.checked));
      settings.onChange((p) => (box.checked = p[key]));
    }
    parent.appendChild(this.root);
    this.stats = $(this.root, '.stats');
    this.root.classList.toggle('hidden', !this.visible);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.classList.toggle('hidden', !this.visible);
  }

  update(dt: number, d: DebugData): void {
    if (!this.visible) return;
    this.accum += dt;
    if (this.accum < 0.25) return;
    this.accum = 0;
    const rows: Array<[string, string]> = [
      ['fps', `${d.fps.toFixed(0)}  (${d.frameMs.toFixed(1)} ms)`],
      ['quality', `${d.quality}${d.auto ? ' (auto)' : ' (locked)'}`],
      ['pixel ratio', d.pixelRatio.toFixed(2)],
      ['draw calls', String(d.drawCalls)],
      ['triangles', d.triangles.toLocaleString()],
      ...d.lines,
    ];
    setText(this.stats, rows.map(([k, v]) => `${k.padEnd(12)} ${v}`).join('\n'));
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-q]')) {
      const active = b.dataset['q'] === 'auto' ? d.auto : !d.auto && QUALITY_LEVELS[Number(b.dataset['q'])]?.name === d.quality;
      b.classList.toggle('active', active);
    }
  }
}
