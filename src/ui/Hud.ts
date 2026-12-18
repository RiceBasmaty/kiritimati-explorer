/**
 * Sailing HUD: a heading-up compass with wind and destination marks, speed,
 * point of sail and sail setting. Updates are throttled and diffed so the DOM
 * is touched only when a value visibly changes.
 */
import type { PointOfSail } from '../boat/BoatPhysics';
import { $, el, escapeHtml, setText } from './dom';

export interface HudData {
  heading: number;
  speedKnots: number;
  sail: number;
  windFrom: number;
  windStrength: number;
  pointOfSail: PointOfSail;
  efficiency: number;
  next: { name: string; bearing: number; distanceNm: number } | null;
  /** The place the player is in or off, and its nearest stop. */
  where?: { place: string; stop: string; stopDistance: number; ashore: boolean } | null;
  /** Time-lapse multiplier (1 near land); shown beside the heading when active. */
  timeLapse?: number;
  /** Set while driving the 4x4: the readouts show road speed instead of sailing. */
  drive?: {
    kmh: number;
    onRoad: boolean;
    reverse: boolean;
    /** Replaces the road/off-road readout (on foot: walking, wading; driving: in water, stalled). */
    status?: string;
    /** The key hint under the speed. */
    hint?: string;
  };
}

const TICKS = Array.from({ length: 36 }, (_, i) => {
  const a = i * 10;
  const major = a % 90 === 0;
  return `<line x1="50" y1="${major ? 6 : 8}" x2="50" y2="${major ? 13 : 11}" transform="rotate(${a} 50 50)" class="${major ? 'tick major' : 'tick'}"/>`;
}).join('');

const CARDINALS = (['N', 'E', 'S', 'W'] as const)
  .map((c, i) => `<text x="50" y="22" transform="rotate(${i * 90} 50 50)" class="cardinal${c === 'N' ? ' north' : ''}">${c}</text>`)
  .join('');

export class Hud {
  readonly root: HTMLElement;
  private readonly rose: SVGGElement;
  private readonly windArrow: SVGGElement;
  private readonly nextMark: SVGGElement;
  private readonly speed: HTMLElement;
  private readonly unit: HTMLElement;
  private readonly pos: HTMLElement;
  private readonly sailFill: HTMLElement;
  private readonly sailLabel: HTMLElement;
  private readonly headingLabel: HTMLElement;
  private readonly nextLabel: HTMLElement;
  private readonly toast: HTMLElement;
  private toastTimer = 0;
  private accum = 0;

  constructor(parent: HTMLElement) {
    this.root = el('div', { class: 'hud', 'aria-hidden': 'false' });
    this.root.innerHTML = `
      <section class="panel instrument" aria-label="Instruments">
        <svg class="compass" viewBox="0 0 100 100" role="img" aria-label="Compass">
          <circle cx="50" cy="50" r="47" class="dial"/>
          <g class="rose">${TICKS}${CARDINALS}</g>
          <g class="next-mark"><path d="M50 2 l4 6 h-8z"/></g>
          <g class="wind"><path d="M50 30 L50 58" class="wind-shaft"/><path d="M43 52 L50 64 L57 52" class="wind-head"/></g>
          <path d="M50 40 l5 14 l-5 -3 l-5 3z" class="boat-mark"/>
        </svg>
        <div class="readouts">
          <div class="speed"><span class="speed-value">0.0</span><span class="unit">kn</span></div>
          <div class="pos">in irons</div>
          <div class="heading">HDG 000°</div>
          <div class="sail" title="Sail (W / S)">
            <span class="sail-label">Sail</span>
            <span class="bar"><span class="fill"></span></span>
          </div>
        </div>
      </section>
      <section class="panel next" aria-live="polite"><span class="next-label"></span></section>
      <div class="toast" role="status" aria-live="polite"></div>
    `;
    parent.appendChild(this.root);
    this.rose = $(this.root, '.rose');
    this.windArrow = $(this.root, '.wind');
    this.nextMark = $(this.root, '.next-mark');
    this.speed = $(this.root, '.speed-value');
    this.unit = $(this.root, '.speed .unit');
    this.pos = $(this.root, '.pos');
    this.sailFill = $(this.root, '.sail .fill');
    this.sailLabel = $(this.root, '.sail-label');
    this.headingLabel = $(this.root, '.heading');
    this.nextLabel = $(this.root, '.next-label');
    this.toast = $(this.root, '.toast');
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  showToast(html: string, seconds = 4): void {
    this.toast.innerHTML = html;
    this.toast.classList.add('show');
    this.toastTimer = seconds;
  }

  update(dt: number, d: HudData): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
    // Rotations every frame (cheap, compositor-only); text at ~12 Hz.
    const hDeg = (d.heading * 180) / Math.PI;
    this.rose.setAttribute('transform', `rotate(${-hDeg} 50 50)`);
    // The arrow is drawn pointing down (blowing from the bow to the stern), so
    // rotating it by the relative wind-from angle shows where the wind blows TO.
    const windRelDeg = (d.windFrom * 180) / Math.PI - hDeg;
    this.windArrow.setAttribute('transform', `rotate(${windRelDeg} 50 50)`);
    this.windArrow.style.opacity = String(0.55 + 0.45 * Math.min(1, d.windStrength));
    if (d.next) this.nextMark.setAttribute('transform', `rotate(${d.next.bearing - hDeg} 50 50)`);
    this.nextMark.style.display = d.next ? '' : 'none';
    this.sailFill.style.transform = `scaleX(${d.sail.toFixed(3)})`;

    this.accum += dt;
    if (this.accum < 0.08) return;
    this.accum = 0;
    const driving = !!d.drive;
    if (this.root.dataset['vehicle'] !== (driving ? 'car' : 'boat')) this.root.dataset['vehicle'] = driving ? 'car' : 'boat';
    if (d.drive) {
      setText(this.speed, String(Math.round(d.drive.kmh)));
      setText(this.unit, 'km/h');
      setText(this.pos, d.drive.status ?? (d.drive.reverse ? 'reverse' : d.drive.onRoad ? 'on the road' : 'off-road'));
      this.pos.dataset['quality'] = d.drive.status === 'stalled' ? 'poor' : d.drive.onRoad ? 'good' : 'ok';
      setText(this.headingLabel, `HDG ${String(Math.round((hDeg + 360) % 360)).padStart(3, '0')}°`);
      setText(this.sailLabel, d.drive.hint ?? 'E · back to the boat');
      this.updateNext(d);
      return;
    }
    setText(this.unit, 'kn');
    setText(this.speed, d.speedKnots.toFixed(1));
    setText(this.pos, d.pointOfSail);
    this.pos.dataset['quality'] = d.efficiency > 0.75 ? 'good' : d.efficiency > 0.3 ? 'ok' : 'poor';
    const lapse = d.timeLapse ?? 1;
    const lapseText = lapse < 1.05 ? '' : ` · time ×${lapse < 10 ? lapse.toFixed(1) : Math.round(lapse)}`;
    setText(this.headingLabel, `HDG ${String(Math.round((hDeg + 360) % 360)).padStart(3, '0')}°${lapseText}`);
    setText(this.sailLabel, d.sail < 0.02 ? 'Sail furled' : d.sail > 0.98 ? 'Full sail' : `Sail ${Math.round(d.sail * 100)}%`);
    this.updateNext(d);
  }

  private updateNext(d: HudData): void {
    const w = d.where;
    const nextText = d.next
      ? `Next · <strong>${escapeHtml(d.next.name)}</strong> · ${String(Math.round(d.next.bearing)).padStart(3, '0')}° · ${Math.round(d.next.distanceNm).toLocaleString()} nm`
      : w
        ? `${w.ashore ? '' : 'Off '}<strong>${escapeHtml(w.place)}</strong> · ${w.stopDistance < 120 ? `at ${escapeHtml(w.stop)}` : `${escapeHtml(w.stop)} ${formatDistance(w.stopDistance)}`}`
        : 'Open ocean';
    if (this.nextLabel.innerHTML !== nextText) this.nextLabel.innerHTML = nextText;
  }
}

/** Game metres as a short distance: 80 m, 450 m, 1.2 km. */
function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}
