/** Title card shown over the live scene until the player sets sail. */
import { $, el } from './dom';

export class TitleScreen {
  private readonly root: HTMLElement;

  constructor(parent: HTMLElement, onStart: () => void) {
    this.root = el('div', { class: 'title-screen', role: 'dialog', 'aria-labelledby': 'title-heading' });
    this.root.innerHTML = `
      <div class="title-card">
        <p class="eyebrow">Sydney Harbour → Kiritimati</p>
        <h1 id="title-heading">Pacific Passage</h1>
        <p class="lede">Sail a small wooden boat across the Pacific to the first sunrise of the new year.</p>
        <button class="btn primary" type="button" data-action="start">Set sail</button>
        <dl class="controls">
          <div><dt><kbd>W</kbd><kbd>S</kbd></dt><dd>Raise / lower sail</dd></div>
          <div><dt><kbd>A</kbd><kbd>D</kbd></dt><dd>Steer</dd></div>
          <div><dt><kbd>Drag</kbd><kbd>Wheel</kbd></dt><dd>Look around / zoom</dd></div>
        </dl>
        <p class="tip">Tip: the trade wind blows from the east. You can't sail straight into it, so sail across it and zig-zag.</p>
      </div>
    `;
    parent.appendChild(this.root);
    const btn = $<HTMLButtonElement>(this.root, '[data-action="start"]');
    btn.addEventListener('click', () => {
      this.hide();
      onStart();
    });
    queueMicrotask(() => btn.focus());
  }

  hide(): void {
    this.root.classList.add('leaving');
    window.setTimeout(() => this.root.remove(), 600);
  }
}
